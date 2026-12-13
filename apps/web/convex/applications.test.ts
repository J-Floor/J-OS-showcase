import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { convexTest, type TestConvex } from "convex-test";
import { ConvexError } from "convex/values";
import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	onTestFinished,
	vi,
} from "vitest";

import { activityRowShape } from "../test-stubs/activityRowShape.ts";
import { withAuthComponents } from "../test-stubs/authComponents.ts";
import { loginEmail, seedLogin } from "../test-stubs/logins.ts";
import { runAndCollectLogs } from "../test-stubs/runAndCollectLogs.ts";
import { someoneIn } from "../test-stubs/someoneIn.ts";
import { stubRecaptcha } from "../test-stubs/stubRecaptcha.ts";

import { api, components, internal } from "./_generated/api";
import { validateApplicationInput } from "./applications.ts";
import type { ActivityKind } from "./lib/activity/kinds.ts";
import { hashConfirmToken, issueToken } from "./lib/confirmToken.ts";
import { cliMessages } from "./lib/errors/cli.ts";
import {
	EMAIL_LIMIT_COUNT,
	PUBLIC_SUBMIT_PER_HOUR,
	rateLimiter,
} from "./lib/rateLimit.ts";
import { passesRecaptcha } from "./lib/recaptcha.ts";
import { SITE_TIMEZONE, zonedLocalFromEpoch } from "./lib/time.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

const seed = {
	firstName: "Ada",
	lastName: "",
	email: "ada@example.com",
	tier: "prospect" as const,
	stage: "unverified" as const,
	stageSince: 0,
};

// Full set of application input fields the public submit collects, reused by the
// insertApplication tests.
const appInput = {
	firstName: "Ada",
	lastName: "Lovelace",
	email: "ada@example.com",
	phone: "+1 555 0100",
	pastBuilt: "An analytical engine.",
	ventureName: "Engine Co",
	description: "Building general-purpose computers.",
	productStage: "prototype" as const,
	fundingStage: "bootstrapped" as const,
	vertical: ["ai" as const],
	teamSize: 3,
	links: [{ label: "", url: "https://example.com" }],
	whyJoin: "To grow Engine Co.",
};

// The confirm token the action mints and hands to insertApplication.
const TOKEN = "a".repeat(64);

// Alias used in the submitApplication verify-email test (matches the form's fields).
const VALID_INPUT = appInput;

// Only a confirm token's hash is stored, so a test that clicks the link reads
// the raw token from the email the action sent. Passes reCAPTCHA as `signup`.
function emailedConfirmToken(): () => string {
	process.env.RESEND_API_KEY = "re_test";
	onTestFinished(() => {
		delete process.env.RESEND_API_KEY;
	});
	const sent: string[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn((url: string, init?: { body?: string }) => {
			if (url.startsWith("https://api.resend.com/")) {
				sent.push(init?.body ?? "");
				return Promise.resolve({ ok: true });
			}
			return Promise.resolve({
				ok: true,
				json: () =>
					Promise.resolve({
						success: true,
						action: "signup",
						score: 0.9,
					}),
			});
		})
	);
	return () => {
		for (const body of sent) {
			const html = (JSON.parse(body) as { html: string }).html;
			const token = /token=([0-9a-f]{64})/.exec(html)?.[1];
			if (token) return token;
		}
		throw new Error("no confirm link emailed");
	};
}

async function seedEvent(backend: ReturnType<typeof convexTest>) {
	const board = await someoneIn("board").signsInTo(backend);
	return board.mutation(api.events.createEvent, {
		name: "Hack Night",
		startsAtLocal: zonedLocalFromEpoch(Date.now(), SITE_TIMEZONE),
		endsAtLocal: zonedLocalFromEpoch(
			Date.now() + 86_400_000,
			SITE_TIMEZONE
		),
	});
}

/** The activityLog rows about one person, optionally of one kind. */
/** The transition rows of one event on a person: the decision's own trail. */
async function decisionRows(
	backend: TestConvex<typeof schema>,
	personId: string,
	event: string
) {
	const rows = await activityFor(backend, personId, "person.transition");
	return rows.filter(
		(row) =>
			row.details.type === "transition" && row.details.event === event
	);
}

async function activityFor(
	backend: TestConvex<typeof schema>,
	personId: string,
	kind?: ActivityKind
) {
	const rows = await backend.run((context) =>
		context.db.query("activityLog").collect()
	);
	return rows.filter(
		(row) =>
			row.personId === personId &&
			(kind === undefined || row.kind === kind)
	);
}

describe("applications", () => {
	it("lists applications", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		await backend.run(async (context) =>
			context.db.insert("people", {
				...seed,
				stage: "verified",
				verifiedAt: 1,
			})
		);
		const all = await board.query(api.applications.list, {});
		expect(all).toHaveLength(1);
		expect(all[0].firstName).toBe("Ada");
	});

	it("list excludes unverified applications", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		await backend.run(async (context) => {
			await context.db.insert("people", {
				firstName: "V",
				lastName: "",
				email: "v@example.com",
				tier: "prospect",
				stage: "verified",
				stageSince: Date.now(),
				verifiedAt: 1,
			});
			await context.db.insert("people", {
				firstName: "U",
				lastName: "",
				email: "u@example.com",
				tier: "prospect",
				stage: "unverified",
				stageSince: Date.now(),
			});
		});
		const rows = await board.query(api.applications.list, {});
		expect(rows.map((row) => row.email)).toEqual(["v@example.com"]);
	});

	it("setScore stores the score and moves a verified prospect into the queue", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await backend.run(async (context) =>
			context.db.insert("people", {
				email: "ada@example.com",
				firstName: "Ada",
				lastName: "Lovelace",
				tier: "prospect",
				stage: "verified",
				stageSince: Date.now(),
				verifiedAt: Date.now(),
			})
		);

		await board.mutation(api.applications.setScore, {
			personId: id,
			value: 7,
		});

		const person = await backend.run(async (context) => context.db.get(id));
		expect(person?.board?.score).toBe(7);
		expect(person?.stage).toBe("queued");
	});

	/**
	 * `setScore` writes the score patch and the `field_edit` audit row BEFORE
	 * asking the machine, then calls `SET_SCORE` through `applyEventIfLegal`,
	 * which silently swallows an illegal transition. That ordering is
	 * prescribed (this task does not change it) — but it means `setScore` is
	 * the one mutation in this task where an ILLEGAL action still writes. A
	 * member is not a state `SET_SCORE` has any rule for, so this documents
	 * exactly what happens: the score and its audit row land, the tier/stage
	 * are untouched, and no "transition" row is ever written for it.
	 */
	it("documents that setScore still writes the score and its audit row even when SET_SCORE is not legal for the person's state", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await backend.run(async (context) =>
			context.db.insert("people", {
				email: "ada@example.com",
				firstName: "Ada",
				lastName: "Lovelace",
				tier: "member",
				stage: "active",
				stageSince: Date.now(),
			})
		);

		await board.mutation(api.applications.setScore, {
			personId: id,
			value: 9,
		});

		const person = await backend.run(async (context) => context.db.get(id));
		// The score patch happened...
		expect(person?.board?.score).toBe(9);
		// ...but the illegal SET_SCORE never moved this member anywhere.
		expect(person?.tier).toBe("member");
		expect(person?.stage).toBe("active");
		expect(
			await activityFor(backend, id, "application.scored")
		).toHaveLength(1);
		expect(
			await activityFor(backend, id, "person.transition")
		).toHaveLength(0);
	});

	it("setScore is a no-op when the value is unchanged (no write, no audit noise)", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await backend.run(async (context) =>
			context.db.insert("people", {
				email: "ada@example.com",
				firstName: "Ada",
				lastName: "Lovelace",
				tier: "prospect",
				stage: "verified",
				stageSince: Date.now(),
				verifiedAt: Date.now(),
			})
		);

		// Clearing an already-unscored person writes nothing — no `board`, no event.
		await board.mutation(api.applications.setScore, { personId: id });
		let person = await backend.run(async (context) => context.db.get(id));
		expect(person?.board).toBeUndefined();

		// Re-setting the same score is a no-op too: exactly one field_edit total.
		await board.mutation(api.applications.setScore, {
			personId: id,
			value: 5,
		});
		await board.mutation(api.applications.setScore, {
			personId: id,
			value: 5,
		});
		person = await backend.run(async (context) => context.db.get(id));
		expect(person?.board?.score).toBe(5);
		expect(
			await activityFor(backend, id, "application.scored")
		).toHaveLength(1);
	});

	it("setScore with no value clears the score and leaves a queued prospect queued", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await backend.run(async (context) =>
			context.db.insert("people", {
				email: "ada@example.com",
				firstName: "Ada",
				lastName: "Lovelace",
				tier: "prospect",
				stage: "verified",
				stageSince: Date.now(),
				verifiedAt: Date.now(),
			})
		);

		// Score first: moves the prospect into the queue.
		await board.mutation(api.applications.setScore, {
			personId: id,
			value: 7,
		});
		const scored = await backend.run((context) => context.db.get(id));
		expect(scored?.stage).toBe("queued");

		// Clearing (no value) wipes the number but does NOT bounce them out of
		// the queue — clearing fires no lifecycle event.
		await board.mutation(api.applications.setScore, { personId: id });

		const person = await backend.run(async (context) => context.db.get(id));
		expect(person?.board?.score).toBeUndefined();
		expect(person?.stage).toBe("queued");
		// The clear is audited too: a 7 → undefined field edit.
		const scoreRows = await activityFor(backend, id, "application.scored");
		expect(scoreRows.map((row) => row.details)).toEqual([
			{ type: "fieldEdit", field: "score", before: null, after: 7 },
			{ type: "fieldEdit", field: "score", before: 7, after: null },
		]);
	});
});

describe("applications.decide", () => {
	it("approves a verified prospect as a guest with a window and a host", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await backend.run(async (context) =>
			context.db.insert("people", {
				email: "ada@example.com",
				firstName: "Ada",
				lastName: "Lovelace",
				tier: "prospect",
				stage: "verified",
				stageSince: Date.now(),
				verifiedAt: Date.now(),
			})
		);
		const until = Date.now() + 30 * 86_400_000;

		await board.mutation(api.applications.decide, {
			personId: id,
			decision: { kind: "guest", until, hostedById: board.id },
		});

		const person = await backend.run(async (context) => context.db.get(id));
		expect(person?.tier).toBe("guest");
		expect(person?.stage).toBe("onboarding");
		expect(person?.accessUntil).toBe(until);
		expect(person?.hostedById).toBe(board.id);
	});

	it("approves a guest with no expiry at all", async () => {
		// The expiry is OPTIONAL. It was optional before the lifecycle cutover
		// (`APPROVE_GUEST` made it mandatory), and the board still needs it for
		// a resident with no end date in sight. `sendApprovalEmail` already
		// branches on a missing `accessUntil` to send the windowless variant.
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await backend.run(async (context) =>
			context.db.insert("people", {
				email: "ada@example.com",
				firstName: "Ada",
				lastName: "Lovelace",
				tier: "prospect",
				stage: "verified",
				stageSince: Date.now(),
				verifiedAt: Date.now(),
			})
		);

		await board.mutation(api.applications.decide, {
			personId: id,
			decision: { kind: "guest", hostedById: board.id },
		});

		const person = await backend.run(async (context) => context.db.get(id));
		expect(person?.tier).toBe("guest");
		expect(person?.stage).toBe("onboarding");
		expect(person?.accessUntil).toBeUndefined();
		expect(person?.accessFrom).toBeTypeOf("number");
		expect(person?.hostedById).toBe(board.id);
	});

	it("withholds the door in the same breath as the approval", async () => {
		// One transaction: a guest is never briefly approved WITH a key before
		// a second call takes it away.
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await backend.run(async (context) =>
			context.db.insert("people", {
				email: "ada@example.com",
				firstName: "Ada",
				lastName: "Lovelace",
				tier: "prospect",
				stage: "verified",
				stageSince: Date.now(),
				verifiedAt: Date.now(),
			})
		);
		const until = Date.now() + 30 * 86_400_000;

		await board.mutation(api.applications.decide, {
			personId: id,
			decision: {
				kind: "guest",
				until,
				hostedById: board.id,
				blockDoor: true,
			},
		});

		const person = await backend.run(async (context) => context.db.get(id));
		expect(person?.tier).toBe("guest");
		expect(person?.door?.override).toBe("force_off");
		// Logged the same way the sheet's own control logs it, so the history
		// does not depend on which surface the decision was made from.
		const door = await backend.run(async (context) =>
			context.db
				.query("activityLog")
				.withIndex("by_personId_and_kind_and_at", (range) =>
					range.eq("personId", id).eq("kind", "door.override")
				)
				.collect()
		);
		expect(door.map((row) => row.details)).toEqual([
			{ type: "doorOverride", state: "force_off" },
		]);
	});

	it("leaves the door alone when access is allowed", async () => {
		// "Yes" is not an override — it must not write `force_on`, which would
		// outlive the access window it is supposed to follow.
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await backend.run(async (context) =>
			context.db.insert("people", {
				email: "ada@example.com",
				firstName: "Ada",
				lastName: "Lovelace",
				tier: "prospect",
				stage: "verified",
				stageSince: Date.now(),
				verifiedAt: Date.now(),
			})
		);

		await board.mutation(api.applications.decide, {
			personId: id,
			decision: {
				kind: "guest",
				until: Date.now() + 30 * 86_400_000,
				hostedById: board.id,
				blockDoor: false,
			},
		});

		const person = await backend.run(async (context) => context.db.get(id));
		expect(person?.door?.override ?? "none").toBe("none");
	});

	it("stamps deniedAt on a denial and lets the board undo it", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await backend.run(async (context) =>
			context.db.insert("people", {
				email: "ada@example.com",
				firstName: "Ada",
				lastName: "Lovelace",
				tier: "prospect",
				stage: "queued",
				stageSince: Date.now(),
				verifiedAt: Date.now(),
			})
		);

		await board.mutation(api.applications.decide, {
			personId: id,
			decision: { kind: "deny" },
		});
		expect(
			await backend.run(async (context) => {
				const record = await context.db.get(id);
				return record?.deniedAt;
			})
		).toBeTypeOf("number");

		await board.mutation(api.applications.undeny, { personId: id });
		const person = await backend.run(async (context) => context.db.get(id));
		expect(person?.stage).toBe("queued");
		expect(person?.deniedAt).toBeUndefined();
	});

	it("refuses to approve a prospect who never confirmed their email, and writes nothing at all", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const stageSince = Date.now();
		const id = await backend.run(async (context) =>
			context.db.insert("people", {
				email: "ada@example.com",
				firstName: "Ada",
				lastName: "Lovelace",
				tier: "prospect",
				stage: "unverified",
				stageSince,
			})
		);

		await expect(
			board.mutation(api.applications.decide, {
				personId: id,
				decision: { kind: "member" },
			})
		).toBeRefusedAs("IllegalTransition");

		// An illegal event must leave the row, the audit log and the scheduler
		// completely untouched — `reduce` throws before `applyEvent`'s first
		// write, so there is nothing to roll back.
		const person = await backend.run(async (context) => context.db.get(id));
		expect(person?.tier).toBe("prospect");
		expect(person?.stage).toBe("unverified");
		expect(person?.stageSince).toBe(stageSince);
		expect(await activityFor(backend, id)).toHaveLength(0);
		const jobs = await backend.run((context) =>
			context.db.system.query("_scheduled_functions").collect()
		);
		expect(jobs).toHaveLength(0);
	});

	// `board.active` has never had an `APPROVE_*`/`DENY` edge in `TABLE`, so a
	// board member is protected structurally now rather than by the old
	// "never downgrades or touches a board person" check on `type`. This is
	// that same guard re-homed at the new layer: it would catch a future
	// stray edge added to `board.active` by mistake.
	it("never touches a board person: decide() is illegal from board.active", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const boardPersonId = await backend.run(async (context) =>
			context.db.insert("people", {
				email: "other-board@example.com",
				firstName: "Other",
				lastName: "Board",
				tier: "board",
				stage: "active",
				stageSince: Date.now(),
			})
		);

		await expect(
			board.mutation(api.applications.decide, {
				personId: boardPersonId,
				decision: { kind: "member" },
			})
		).toBeRefusedAs("IllegalTransition");

		const person = await backend.run(async (context) =>
			context.db.get(boardPersonId)
		);
		expect(person?.tier).toBe("board");
		expect(person?.stage).toBe("active");
	});
});

describe("insertApplication", () => {
	it("inserts a pending application row", async () => {
		const backend = convexTest(schema, modules);
		const id = await backend.mutation(
			internal.applications.insertApplication,
			{
				...appInput,
				token: TOKEN,
			}
		);
		const doc = await backend.run(async (context) => context.db.get(id));
		expect(doc?.tier).toBe("prospect");
		expect(doc?.stage).toBe("unverified");
		expect(doc?.firstName).toBe("Ada");
		expect(doc?.lastName).toBe("Lovelace");
		expect(doc?.venture?.name).toBe("Engine Co");
		expect(doc?.vertical).toEqual(["ai"]);
		expect(typeof doc?.submittedAt).toBe("number");
		expect(doc?.verifiedAt).toBeUndefined();
		const tokens = await backend.run((context) =>
			context.db.query("confirmTokens").collect()
		);
		expect(tokens).toHaveLength(1);
		expect(tokens[0]).toMatchObject({
			tokenHash: await hashConfirmToken(TOKEN),
			purpose: "application",
			personId: id,
		});
		expect(tokens[0].payload).toBeUndefined();
	});

	it("stores the names trimmed", async () => {
		const backend = convexTest(schema, modules);
		const id = await backend.mutation(
			internal.applications.insertApplication,
			{
				...appInput,
				firstName: "  Ada ",
				lastName: " Lovelace  ",
				token: TOKEN,
			}
		);
		const doc = await backend.run(async (context) => context.db.get(id));
		expect(doc?.firstName).toBe("Ada");
		expect(doc?.lastName).toBe("Lovelace");
	});

	it("refuses a blank name and writes no person row", async () => {
		const backend = convexTest(schema, modules);
		await expect(
			backend.mutation(internal.applications.insertApplication, {
				...appInput,
				firstName: "   ",
				token: TOKEN,
			})
		).toBeRefusedAs("FirstNameRequired");
		const rows = await backend.run((context) =>
			context.db.query("people").collect()
		);
		expect(rows).toEqual([]);
	});

	it("a blank optional text is absent, never stored as an empty string", async () => {
		const backend = convexTest(schema, modules);
		const id = await backend.mutation(
			internal.applications.insertApplication,
			{
				...appInput,
				phone: "  ",
				ventureName: "",
				description: " ",
				pastBuilt: "",
				whyJoin: "",
				token: TOKEN,
			}
		);
		const doc = await backend.run(async (context) => context.db.get(id));
		expect("phone" in (doc ?? {})).toBe(false);
		const venture = Object.keys(doc?.venture ?? {});
		for (const key of ["name", "description", "pastBuilt", "whyJoin"]) {
			expect(venture).not.toContain(key);
		}
	});

	it("a blocked application that races the action throws a reason-free error", async () => {
		const backend = convexTest(schema, modules);
		await backend.run((context) =>
			context.db.insert("people", {
				...seed,
				email: appInput.email,
				tier: "member",
				stage: "active",
			})
		);
		const err = await backend
			.mutation(internal.applications.insertApplication, {
				...appInput,
				token: TOKEN,
			})
			.catch((error: unknown) => error as Error);
		expect(err).toBeInstanceOf(Error);
		expect((err as Error).message).toMatch(/ApplicationBlocked/);
	});

	it("schedules a link reputation check when the application has links", async () => {
		const backend = convexTest(schema, modules);
		vi.stubEnv("SAFE_BROWSING_API_KEY", "");
		// The check warns (not logs) when the key is unset; capture that too.
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
		try {
			await runAndCollectLogs(backend, () =>
				backend.mutation(internal.applications.insertApplication, {
					...appInput,
					token: TOKEN,
				})
			);
			const warned = warnSpy.mock.calls.map((call) =>
				call.map(String).join(" ")
			);
			expect(warned.join("\n")).toContain(
				"[linkSafety] SAFE_BROWSING_API_KEY not set"
			);
		} finally {
			warnSpy.mockRestore();
			vi.unstubAllEnvs();
		}
	});

	it("upserts the existing unverified row for the same email (no duplicate)", async () => {
		const backend = convexTest(schema, modules);
		const first = await backend.mutation(
			internal.applications.insertApplication,
			{ ...appInput, token: TOKEN }
		);
		const second = await backend.mutation(
			internal.applications.insertApplication,
			{
				...appInput,
				token: TOKEN,
				ventureName: "Engine Co v2",
			}
		);
		expect(second).toBe(first);
		const all = await backend.run(async (context) =>
			context.db
				.query("people")
				.withIndex("by_email", (range) =>
					range.eq("email", appInput.email)
				)
				.collect()
		);
		expect(all).toHaveLength(1);
		expect(all[0].venture?.name).toBe("Engine Co v2");
	});

	it("reuses the existing row when the email differs only in case, and stores it lowercased", async () => {
		const backend = convexTest(schema, modules);
		const first = await backend.mutation(
			internal.applications.insertApplication,
			{ ...appInput, token: TOKEN }
		);
		const second = await backend.mutation(
			internal.applications.insertApplication,
			{ ...appInput, token: TOKEN, email: "Ada@Example.COM" }
		);
		expect(second).toBe(first);
		const all = await backend.run((context) =>
			context.db.query("people").collect()
		);
		expect(all.map((person) => person.email)).toEqual([appInput.email]);
	});

	it("reuses the row on an edit-before-confirm re-submission", async () => {
		const backend = convexTest(schema, modules);
		await backend.run(async (context) => {
			await context.db.insert("people", {
				email: "ada@example.com",
				firstName: "Ada",
				lastName: "Old",
				tier: "prospect",
				stage: "unverified",
				stageSince: Date.now(),
				venture: { name: "Old Co" },
			});
		});

		await backend.mutation(internal.applications.insertApplication, {
			...appInput,
			email: "ada@example.com",
			ventureName: "New Co",
			token: "tok",
		});

		const rows = await backend.run(async (context) =>
			context.db.query("people").collect()
		);
		expect(rows).toHaveLength(1);
		expect(rows[0].venture?.name).toBe("New Co");
		expect(rows[0].stage).toBe("unverified");
	});
});

describe("validateApplicationInput", () => {
	it("accepts a fully valid input", () => {
		expect(validateApplicationInput(appInput).isOk()).toBe(true);
	});

	it("rejects teamSize of 0", () => {
		const result = validateApplicationInput({ ...appInput, teamSize: 0 });
		expect(result.isErr() && result.error.type).toBe("InvalidApplication");
	});

	it("rejects a negative teamSize", () => {
		const result = validateApplicationInput({ ...appInput, teamSize: -3 });
		expect(result.isErr() && result.error.type).toBe("InvalidApplication");
	});

	it("rejects a non-integer teamSize", () => {
		const result = validateApplicationInput({ ...appInput, teamSize: 2.5 });
		expect(result.isErr() && result.error.type).toBe("InvalidApplication");
	});

	it("rejects an empty vertical array", () => {
		const result = validateApplicationInput({ ...appInput, vertical: [] });
		expect(result.isErr() && result.error.type).toBe("InvalidApplication");
	});

	it("rejects a malformed email", () => {
		const result = validateApplicationInput({
			...appInput,
			email: "not-an-email",
		});
		expect(result.isErr() && result.error.type).toBe("InvalidApplication");
	});

	it("rejects an over-long firstName", () => {
		const result = validateApplicationInput({
			...appInput,
			firstName: "a".repeat(201),
		});
		expect(result.isErr() && result.error.type).toBe("InvalidApplication");
	});

	it("rejects an over-long lastName", () => {
		const result = validateApplicationInput({
			...appInput,
			lastName: "a".repeat(201),
		});
		expect(result.isErr() && result.error.type).toBe("InvalidApplication");
	});

	it("rejects an over-long ventureName", () => {
		const result = validateApplicationInput({
			...appInput,
			ventureName: "a".repeat(301),
		});
		expect(result.isErr() && result.error.type).toBe("InvalidApplication");
	});

	it("rejects an over-long phone", () => {
		const result = validateApplicationInput({
			...appInput,
			phone: "1".repeat(51),
		});
		expect(result.isErr() && result.error.type).toBe("InvalidApplication");
	});

	it("rejects an email longer than 254 characters", () => {
		const local = "a".repeat(250);
		const result = validateApplicationInput({
			...appInput,
			email: `${local}@x.co`,
		});
		expect(result.isErr() && result.error.type).toBe("InvalidApplication");
	});

	it("accepts an email of exactly 254 characters", () => {
		const local = "a".repeat(249);
		expect(
			validateApplicationInput({
				...appInput,
				email: `${local}@x.co`,
			}).isOk()
		).toBe(true);
	});

	it("rejects an over-long referral", () => {
		const result = validateApplicationInput({
			...appInput,
			referral: "a".repeat(321),
		});
		expect(result.isErr() && result.error.type).toBe("InvalidApplication");
	});

	it("rejects an over-long pastBuilt", () => {
		const result = validateApplicationInput({
			...appInput,
			pastBuilt: "a".repeat(5001),
		});
		expect(result.isErr() && result.error.type).toBe("InvalidApplication");
	});

	it("rejects an over-long description", () => {
		const result = validateApplicationInput({
			...appInput,
			description: "a".repeat(5001),
		});
		expect(result.isErr() && result.error.type).toBe("InvalidApplication");
	});

	it("rejects an over-long whyJoin", () => {
		const result = validateApplicationInput({
			...appInput,
			whyJoin: "a".repeat(5001),
		});
		expect(result.isErr() && result.error.type).toBe("InvalidApplication");
	});
});

describe("insertApplication validation", () => {
	it("rejects a link with an empty url (the link normalizer's check)", async () => {
		const backend = convexTest(schema, modules);
		await expect(
			backend.mutation(internal.applications.insertApplication, {
				...appInput,
				token: TOKEN,
				links: [{ label: "site", url: "" }],
			})
		).toBeRefusedAs("LinkNotHttp");
		expect(
			await backend.run((context) => context.db.query("people").collect())
		).toHaveLength(0);
	});

	it("rejects more than 4 links", async () => {
		const backend = convexTest(schema, modules);
		const links = Array.from({ length: 5 }, () => ({
			label: "",
			url: "https://example.com",
		}));
		await expect(
			backend.mutation(internal.applications.insertApplication, {
				...appInput,
				token: TOKEN,
				links,
			})
		).toBeRefusedAs("TooManyLinks");
	});

	it("rejects an over-long link url", async () => {
		const backend = convexTest(schema, modules);
		await expect(
			backend.mutation(internal.applications.insertApplication, {
				...appInput,
				token: TOKEN,
				links: [{ label: "", url: `https://x.co/${"a".repeat(2001)}` }],
			})
		).toBeRefusedAs("LinkTooLong");
	});

	it("rejects an over-long link label", async () => {
		const backend = convexTest(schema, modules);
		await expect(
			backend.mutation(internal.applications.insertApplication, {
				...appInput,
				token: TOKEN,
				links: [{ label: "a".repeat(201), url: "https://example.com" }],
			})
		).toBeRefusedAs("LinkTooLong");
	});

	it("stores the links normalized", async () => {
		const backend = convexTest(schema, modules);
		const id = await backend.mutation(
			internal.applications.insertApplication,
			{
				...appInput,
				token: TOKEN,
				links: [{ label: "", url: "  https://example.com/a  " }],
			}
		);
		const doc = await backend.run((context) => context.db.get(id));
		expect(doc?.venture?.links).toEqual([
			{ label: "", url: "https://example.com/a" },
		]);
	});

	it("rejects malformed input before writing any row", async () => {
		const backend = convexTest(schema, modules);
		await expect(
			backend.mutation(internal.applications.insertApplication, {
				...appInput,
				token: TOKEN,
				teamSize: 0,
			})
		).toBeRefusedAs("InvalidApplication");
		const all = await backend.run(async (context) =>
			context.db.query("people").collect()
		);
		expect(all).toHaveLength(0);
	});
});

function passFetch() {
	stubRecaptcha({
		success: true,
		action: "signup",
		score: 0.9,
	});
}

function captureEmails() {
	process.env.RESEND_API_KEY = "re_test";
	process.env.RECAPTCHA_SECRET = "secret";
	const sent: string[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn((url: string, init?: { body?: string }) => {
			if (url.includes("api.resend.com")) {
				sent.push(init?.body ?? "");
				return Promise.resolve({ ok: true });
			}
			return Promise.resolve({
				ok: true,
				json: () =>
					Promise.resolve({
						success: true,
						action: "signup",
						score: 0.9,
					}),
			});
		})
	);
	return sent;
}

function subjectOf(body: string): string {
	return (JSON.parse(body) as { subject: string }).subject;
}

describe("submitApplication", () => {
	const validToken = { ...appInput, token: "x" };

	afterEach(() => {
		vi.unstubAllGlobals();
		delete process.env.RECAPTCHA_SECRET;
	});

	it("throws a distinct error when the reCAPTCHA secret is not configured", async () => {
		delete process.env.RECAPTCHA_SECRET;
		const backend = convexTest(schema, modules);
		registerRateLimiter(backend);
		await expect(
			backend.action(api.applications.submitApplication, validToken)
		).rejects.toThrow("reCAPTCHA is not configured");
		const all = await backend.run(async (context) =>
			context.db.query("people").collect()
		);
		expect(all).toHaveLength(0);
	});

	it("reports a rejected fetch as RecaptchaUnavailable (no row)", async () => {
		process.env.RECAPTCHA_SECRET = "secret";
		vi.stubGlobal(
			"fetch",
			vi.fn(() => Promise.reject(new Error("network down")))
		);
		const backend = convexTest(schema, modules);
		registerRateLimiter(backend);
		await expect(
			backend.action(api.applications.submitApplication, validToken)
		).toBeRefusedAs("RecaptchaUnavailable");
		const all = await backend.run(async (context) =>
			context.db.query("people").collect()
		);
		expect(all).toHaveLength(0);
	});

	it("reports a non-2xx response as RecaptchaUnavailable (no row)", async () => {
		process.env.RECAPTCHA_SECRET = "secret";
		vi.stubGlobal(
			"fetch",
			vi.fn(() =>
				Promise.resolve({
					ok: false,
					json: () =>
						Promise.resolve({
							success: true,
							action: "signup",
							score: 0.9,
						}),
				})
			)
		);
		const backend = convexTest(schema, modules);
		registerRateLimiter(backend);
		await expect(
			backend.action(api.applications.submitApplication, validToken)
		).toBeRefusedAs("RecaptchaUnavailable");
		const all = await backend.run(async (context) =>
			context.db.query("people").collect()
		);
		expect(all).toHaveLength(0);
	});

	it("reports a non-JSON body as RecaptchaUnavailable (no row)", async () => {
		process.env.RECAPTCHA_SECRET = "secret";
		vi.stubGlobal(
			"fetch",
			vi.fn(() =>
				Promise.resolve({
					ok: true,
					json: () => Promise.reject(new SyntaxError("not json")),
				})
			)
		);
		const backend = convexTest(schema, modules);
		registerRateLimiter(backend);
		await expect(
			backend.action(api.applications.submitApplication, validToken)
		).toBeRefusedAs("RecaptchaUnavailable");
		const all = await backend.run(async (context) =>
			context.db.query("people").collect()
		);
		expect(all).toHaveLength(0);
	});

	it("inserts a pending row on a passing verification and does not store the token", async () => {
		process.env.RECAPTCHA_SECRET = "secret";
		stubRecaptcha({
			success: true,
			action: "signup",
			score: 0.9,
		});
		const backend = convexTest(schema, modules);
		registerRateLimiter(backend);
		const result = await backend.action(
			api.applications.submitApplication,
			validToken
		);
		expect(result).toEqual({ status: "pending" });
		const documents = await backend.run(async (context) =>
			context.db
				.query("people")
				.withIndex("by_email", (range) =>
					range.eq("email", appInput.email)
				)
				.collect()
		);
		expect(documents).toHaveLength(1);
		const doc = documents[0];
		expect(doc.tier).toBe("prospect");
		expect(doc.stage).toBe("unverified");
		expect(doc.email).toBe(appInput.email);
		expect(doc.venture?.name).toBe(appInput.ventureName);
		expect((doc as Record<string, unknown>).token).toBeUndefined();
	});

	it("throws on invalid input even when verification passes", async () => {
		process.env.RECAPTCHA_SECRET = "secret";
		stubRecaptcha({
			success: true,
			action: "signup",
			score: 0.9,
		});
		const backend = convexTest(schema, modules);
		registerRateLimiter(backend);
		await expect(
			backend.action(api.applications.submitApplication, {
				...validToken,
				teamSize: 0,
			})
		).toBeRefusedAs("InvalidApplication");
		const all = await backend.run(async (context) =>
			context.db.query("people").collect()
		);
		expect(all).toHaveLength(0);
	});

	it("sends a verify-application email (not application-received) on a fresh submit", async () => {
		process.env.RECAPTCHA_SECRET = "secret";
		passFetch();
		const backend = convexTest(schema, modules);
		registerRateLimiter(backend);
		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
		await backend.action(api.applications.submitApplication, validToken);
		const msgs = logSpy.mock.calls.map((call) => call.join(" "));
		logSpy.mockRestore();
		expect(
			msgs.some((message) => message.includes("[verify-application]"))
		).toBe(true);
		expect(
			msgs.some((message) => message.includes("[application-received]"))
		).toBe(false);
	});

	describe("submitted text never reaches an unconfirmed address", () => {
		const typed = {
			...validToken,
			firstName: "Mallory",
			lastName: "Attacker",
			ventureName: "URGENT pay https://evil.example/pay",
		};
		const SUBMITTED = ["Mallory", "Attacker", "URGENT", "evil.example"];

		afterEach(() => {
			delete process.env.RESEND_API_KEY;
		});

		async function submitAgainst(existing: Record<string, unknown> | null) {
			const sent = captureEmails();
			const backend = convexTest(schema, modules);
			registerRateLimiter(backend);
			if (existing) {
				await backend.run(async (context) =>
					context.db.insert("people", {
						email: appInput.email,
						firstName: "Ada",
						lastName: "",
						tier: "prospect",
						stage: "verified",
						stageSince: Date.now(),
						...existing,
					})
				);
			}
			await backend.action(api.applications.submitApplication, typed);
			expect(sent).toHaveLength(1);
			return sent[0];
		}

		function expectNoSubmittedText(body: string) {
			for (const word of SUBMITTED) expect(body).not.toContain(word);
		}

		it("verify email", async () => {
			const body = await submitAgainst(null);
			expect(subjectOf(body)).toBe("Confirm your J floor application");
			expectNoSubmittedText(body);
		});

		it("already-active email names the stored person, not the typed name", async () => {
			const body = await submitAgainst({
				firstName: "Grace",
				tier: "member",
				stage: "active",
			});
			expect(subjectOf(body)).toBe("You already have access to J floor");
			expectNoSubmittedText(body);
			expect(body).toContain("Grace");
		});

		it("debounce email", async () => {
			const body = await submitAgainst({
				firstName: "Grace",
				stage: "denied",
				deniedAt: Date.now() - 1000,
			});
			expect(subjectOf(body)).toBe("About your J floor application");
			expectNoSubmittedText(body);
		});

		it("under-review email", async () => {
			const body = await submitAgainst({
				firstName: "Grace",
				verifiedAt: Date.now() - 1000,
			});
			expect(subjectOf(body)).toBe(
				"Your J floor application is with the board"
			);
			expectNoSubmittedText(body);
		});
	});

	it("blocks (writes no row) and emails when the person already has access", async () => {
		process.env.RECAPTCHA_SECRET = "secret";
		passFetch();
		const backend = convexTest(schema, modules);
		registerRateLimiter(backend);
		await backend.run(async (context) =>
			context.db.insert("people", {
				email: appInput.email,
				firstName: "Ada",
				lastName: "",
				tier: "member",
				stage: "active",
				stageSince: Date.now(),
			})
		);
		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
		const result = await backend.action(
			api.applications.submitApplication,
			validToken
		);
		const msgs = logSpy.mock.calls.map((call) => call.join(" "));
		logSpy.mockRestore();
		expect(result).toEqual({ status: "pending" });
		const apps = await backend.run(async (context) =>
			context.db
				.query("people")
				.withIndex("by_email", (range) =>
					range.eq("email", appInput.email)
				)
				.collect()
		);
		expect(apps).toHaveLength(1); // only the pre-existing member row
		expect(
			msgs.some((message) => message.includes("[already-active]"))
		).toBe(true);
	});

	it("matches an active member whatever the case of the submitted email", async () => {
		process.env.RECAPTCHA_SECRET = "secret";
		passFetch();
		const backend = convexTest(schema, modules);
		registerRateLimiter(backend);
		await backend.run(async (context) =>
			context.db.insert("people", {
				email: appInput.email,
				firstName: "Ada",
				lastName: "",
				tier: "member",
				stage: "active",
				stageSince: Date.now(),
			})
		);
		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
		const result = await backend.action(
			api.applications.submitApplication,
			{
				...validToken,
				email: "ADA@example.com",
			}
		);
		const msgs = logSpy.mock.calls.map((call) => call.join(" "));
		logSpy.mockRestore();
		expect(
			msgs.some((message) =>
				message.includes("[already-active] ada@example.com")
			)
		).toBe(true);
		expect(result).toEqual({ status: "pending" });
		const people = await backend.run((context) =>
			context.db.query("people").collect()
		);
		expect(people.map((person) => person.email)).toEqual([appInput.email]);
	});

	it.each([
		["a zero team size", { teamSize: 0 }],
		[
			"an unsafe link",
			{ links: [{ label: "x", url: "javascript:alert(1)" }] },
		],
	])(
		"rejects %s identically for a member and an unknown address",
		async (_name, bad) => {
			process.env.RECAPTCHA_SECRET = "secret";
			passFetch();
			const backend = convexTest(schema, modules);
			registerRateLimiter(backend);
			await backend.run(async (context) =>
				context.db.insert("people", {
					email: "member@example.com",
					firstName: "Mem",
					lastName: "",
					tier: "member",
					stage: "active",
					stageSince: Date.now(),
				})
			);
			async function messageFor(email: string) {
				try {
					await backend.action(api.applications.submitApplication, {
						...validToken,
						email,
						...bad,
					});
				} catch (error) {
					return error instanceof Error
						? error.message
						: String(error);
				}
				return "no error";
			}
			const forMember = await messageFor("member@example.com");
			const forStranger = await messageFor("stranger@example.com");
			expect(forStranger).not.toBe("no error");
			expect(forMember).toBe(forStranger);
		}
	);

	it("submit writes an UNVERIFIED row and logs the verify email (not received)", async () => {
		process.env.RECAPTCHA_SECRET = "x";
		const backend = convexTest(schema, modules);
		registerRateLimiter(backend);
		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
		// Stub siteverify to succeed.
		stubRecaptcha({
			success: true,
			action: "signup",
			score: 0.9,
		});
		const result = await backend.action(
			api.applications.submitApplication,
			{
				...VALID_INPUT,
				token: "t",
			}
		);
		expect(result).toEqual({ status: "pending" });
		const row = await backend.run((context) =>
			context.db
				.query("people")
				.withIndex("by_email", (range) =>
					range.eq("email", VALID_INPUT.email)
				)
				.unique()
		);
		expect(row?.verifiedAt).toBeUndefined();
		const tokens = await backend.run((context) =>
			context.db.query("confirmTokens").collect()
		);
		expect(tokens).toHaveLength(1);
		expect(tokens[0].tokenHash).toMatch(/^[0-9a-f]{64}$/);
		expect(tokens[0].purpose).toBe("application");
		expect(tokens[0].personId).toBe(row?._id);
		const logs = logSpy.mock.calls.map((call) =>
			call.map(String).join(" ")
		);
		expect(
			logs.some((message) => message.includes("[verify-application]"))
		).toBe(true);
		expect(
			logs.some((message) => message.includes("[application-received]"))
		).toBe(false);
		logSpy.mockRestore();
		vi.unstubAllGlobals();
	});

	it("blocks (writes no row) and emails when a denial is within the debounce", async () => {
		process.env.RECAPTCHA_SECRET = "secret";
		passFetch();
		const backend = convexTest(schema, modules);
		registerRateLimiter(backend);
		await backend.run(async (context) =>
			context.db.insert("people", {
				firstName: "Ada",
				lastName: "",
				email: appInput.email,
				tier: "prospect",
				stage: "denied",
				stageSince: Date.now(),
				deniedAt: Date.now() - 1000,
			})
		);
		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
		const result = await backend.action(
			api.applications.submitApplication,
			validToken
		);
		const msgs = logSpy.mock.calls.map((call) => call.join(" "));
		logSpy.mockRestore();
		expect(result).toEqual({ status: "pending" });
		const apps = await backend.run(async (context) =>
			context.db
				.query("people")
				.withIndex("by_email", (range) =>
					range.eq("email", appInput.email)
				)
				.collect()
		);
		expect(apps).toHaveLength(1); // only the pre-existing denied row
		expect(
			msgs.some((message) => message.includes("[reapply-after]"))
		).toBe(true);
	});

	it("blocks and emails already-under-review when a verified pending application exists", async () => {
		process.env.RECAPTCHA_SECRET = "secret";
		passFetch();
		const backend = convexTest(schema, modules);
		registerRateLimiter(backend);
		// Insert a verified, non-denied prospect row for the same email.
		await backend.run(async (context) =>
			context.db.insert("people", {
				firstName: "Ada",
				lastName: "",
				email: appInput.email,
				tier: "prospect",
				stage: "verified",
				stageSince: Date.now(),
				verifiedAt: Date.now() - 1000,
			})
		);
		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
		const result = await backend.action(
			api.applications.submitApplication,
			validToken
		);
		const msgs = logSpy.mock.calls.map((call) => call.join(" "));
		logSpy.mockRestore();
		expect(result).toEqual({ status: "pending" });
		// Told by email, not by the response.
		expect(
			msgs.some((message) =>
				message.includes("[already-under-review] ada@example.com")
			)
		).toBe(true);
		expect(
			msgs.some((message) => message.includes("[already-active]"))
		).toBe(false);
		expect(
			msgs.some((message) => message.includes("[reapply-after]"))
		).toBe(false);
		expect(
			msgs.some((message) => message.includes("[verify-application]"))
		).toBe(false);
		// The pre-existing row is unchanged; no new row inserted.
		const apps = await backend.run(async (context) =>
			context.db
				.query("people")
				.withIndex("by_email", (range) =>
					range.eq("email", appInput.email)
				)
				.collect()
		);
		expect(apps).toHaveLength(1);
	});

	it("a confirmed event visitor's application is staged: same person, nothing changes until confirmed, attendance kept", async () => {
		process.env.RECAPTCHA_SECRET = "secret";
		const emailedToken = emailedConfirmToken();
		const backend = convexTest(schema, modules);
		registerRateLimiter(backend);
		const eventId = await seedEvent(backend);
		const visitorId = await backend.run(async (context) => {
			const id = await context.db.insert("people", {
				email: appInput.email,
				firstName: "Ada",
				lastName: "Visitor",
				tier: "visitor",
				stage: "verified",
				stageSince: Date.now(),
				verifiedAt: Date.now() - 1000,
				provenance: "signup",
				door: { override: "none" },
				board: {},
			});
			await context.db.insert("eventAttendance", {
				personId: id,
				eventId,
				confirmedAt: Date.now() - 1000,
			});
			return id;
		});

		const result = await backend.action(
			api.applications.submitApplication,
			validToken
		);
		expect(result).toEqual({ status: "pending" });

		const people = await backend.run(async (context) =>
			context.db
				.query("people")
				.withIndex("by_email", (range) =>
					range.eq("email", appInput.email)
				)
				.collect()
		);
		expect(people).toHaveLength(1);
		expect(people[0]._id).toBe(visitorId);
		expect(people[0].tier).toBe("visitor");
		expect(people[0].stage).toBe("verified");
		expect(people[0].lastName).toBe("Visitor");
		const staged = await backend.run((context) =>
			context.db.query("confirmTokens").collect()
		);
		expect(staged).toHaveLength(1);
		expect(staged[0].payload?.lastName).toBe("Lovelace");

		await backend.mutation(
			internal.applications.confirmApplicationByToken,
			{
				token: emailedToken(),
			}
		);
		const confirmed = (await backend.run((context) =>
			context.db.get(visitorId)
		))!;
		expect(confirmed.tier).toBe("prospect");
		expect(confirmed.lastName).toBe("Lovelace");

		const attendance = await backend.run((context) =>
			context.db
				.query("eventAttendance")
				.withIndex("by_person", (range) =>
					range.eq("personId", visitorId)
				)
				.collect()
		);
		expect(attendance).toHaveLength(1);
		expect(attendance[0].eventId).toBe(eventId);
	});

	it("lets an unconfirmed event visitor apply, then records attendance on apply confirm", async () => {
		process.env.RECAPTCHA_SECRET = "secret";
		const emailedToken = emailedConfirmToken();
		const backend = convexTest(schema, modules);
		registerRateLimiter(backend);
		const eventId = await seedEvent(backend);
		const visitorId = await backend.run((context) =>
			context.db.insert("people", {
				email: appInput.email,
				firstName: "Ada",
				lastName: "Visitor",
				tier: "visitor",
				stage: "unverified",
				stageSince: Date.now(),
				provenance: "signup",
				door: { override: "none" },
				board: {},
			})
		);
		await backend.run((context) =>
			issueToken(context, {
				token: "visitor-tok",
				purpose: "visitor",
				personId: visitorId,
				eventId,
				ttlMs: 1000 * 60 * 60,
			})
		);

		const submitted = await backend.action(
			api.applications.submitApplication,
			validToken
		);
		expect(submitted).toEqual({ status: "pending" });

		const afterSubmit = await backend.run((context) =>
			context.db.get(visitorId)
		);
		expect(afterSubmit?.tier).toBe("prospect");
		expect(afterSubmit?.stage).toBe("unverified");
		const appToken = await backend.run((context) =>
			context.db
				.query("confirmTokens")
				.withIndex("by_person_purpose", (range) =>
					range.eq("personId", visitorId).eq("purpose", "application")
				)
				.unique()
		);
		expect(appToken?.tokenHash).toBe(
			await hashConfirmToken(emailedToken())
		);
		expect(appToken?.tokenHash).not.toBe(
			await hashConfirmToken("visitor-tok")
		);

		const confirmed = await backend.action(
			api.applications.confirmApplication,
			{
				token: emailedToken(),
			}
		);
		expect(confirmed).toEqual({ status: "verified" });

		const afterConfirm = await backend.run((context) =>
			context.db.get(visitorId)
		);
		expect(afterConfirm?.tier).toBe("prospect");
		expect(afterConfirm?.stage).toBe("verified");

		const attendance = await backend.run((context) =>
			context.db
				.query("eventAttendance")
				.withIndex("by_person", (range) =>
					range.eq("personId", visitorId)
				)
				.collect()
		);
		expect(attendance).toHaveLength(1);
		expect(attendance[0].eventId).toBe(eventId);
	});

	it("throttles a burst of confirm emails to one applicant address, but still returns pending", async () => {
		process.env.RECAPTCHA_SECRET = "secret";
		passFetch();
		const backend = convexTest(schema, modules);
		registerRateLimiter(backend);
		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
		const args = {
			...appInput,
			email: "burst@example.org",
			token: "captcha",
		};

		// EMAIL_LIMIT_COUNT allowed, one more throttled — all return "pending".
		for (let index = 0; index <= EMAIL_LIMIT_COUNT; index++) {
			const result = await backend.action(
				api.applications.submitApplication,
				args
			);
			expect(result).toEqual({ status: "pending" });
		}

		const logs = logSpy.mock.calls.map((call) =>
			call.map(String).join(" ")
		);
		logSpy.mockRestore();
		// Only EMAIL_LIMIT_COUNT verify-application sends actually went out —
		// the devLog fallback fires once per real send, so the throttled call
		// must not add an extra line.
		expect(
			logs.filter((message) =>
				message.includes("[verify-application] burst@example.org")
			)
		).toHaveLength(EMAIL_LIMIT_COUNT);
	});

	it("a different applicant address in the same window is unaffected by another address's throttling", async () => {
		process.env.RECAPTCHA_SECRET = "secret";
		passFetch();
		const backend = convexTest(schema, modules);
		registerRateLimiter(backend);

		// Exhaust the limit for one address.
		for (let index = 0; index < 4; index++) {
			await backend.action(api.applications.submitApplication, {
				...appInput,
				email: "burst2@example.org",
				token: "captcha",
			});
		}

		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
		const result = await backend.action(
			api.applications.submitApplication,
			{
				...appInput,
				email: "unaffected@example.org",
				token: "captcha",
			}
		);
		const logs = logSpy.mock.calls.map((call) =>
			call.map(String).join(" ")
		);
		logSpy.mockRestore();
		expect(result).toEqual({ status: "pending" });
		expect(
			logs.some((message) =>
				message.includes("[verify-application] unaffected@example.org")
			)
		).toBe(true);
	});

	it("a throttled confirm-path re-submit leaves the armed row untouched and fires no REAPPLY", async () => {
		process.env.RECAPTCHA_SECRET = "secret";
		passFetch();
		const backend = convexTest(schema, modules);
		registerRateLimiter(backend);
		const args = {
			...appInput,
			email: "clobber@example.org",
			token: "captcha",
		};

		// Exhaust the per-address limit with real, delivered confirm sends.
		for (let index = 0; index < EMAIL_LIMIT_COUNT; index++) {
			expect(
				await backend.action(api.applications.submitApplication, args)
			).toEqual({ status: "pending" });
		}
		const armed = await backend.run((context) =>
			context.db
				.query("people")
				.withIndex("by_email", (range) =>
					range.eq("email", "clobber@example.org")
				)
				.unique()
		);
		if (!armed) throw new Error("expected an armed row");
		const eventsBefore = await activityFor(backend, armed._id);

		// Throttled: must return the SAME neutral status a DELIVERED confirm
		// returns (enumeration parity) WITHOUT re-arming the verify token via
		// insertApplication (which would also fire another REAPPLY) — so the
		// last-delivered confirm link stays valid instead of being overwritten
		// with no replacement sent.
		expect(
			await backend.action(api.applications.submitApplication, args)
		).toEqual({ status: "pending" });
		const after = await backend.run((context) =>
			context.db
				.query("people")
				.withIndex("by_email", (range) =>
					range.eq("email", "clobber@example.org")
				)
				.unique()
		);
		expect(after).toEqual(armed);
		const eventsAfter = await activityFor(backend, armed._id);
		expect(eventsAfter).toHaveLength(eventsBefore.length);
	});

	it("throttles a burst of already-active emails to one address, but still returns pending each time", async () => {
		process.env.RECAPTCHA_SECRET = "secret";
		passFetch();
		const backend = convexTest(schema, modules);
		registerRateLimiter(backend);
		await backend.run(async (context) =>
			context.db.insert("people", {
				email: appInput.email,
				firstName: "Ada",
				lastName: "",
				tier: "member",
				stage: "active",
				stageSince: Date.now(),
			})
		);
		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

		// EMAIL_LIMIT_COUNT allowed, one more throttled — all return "pending".
		for (let index = 0; index <= EMAIL_LIMIT_COUNT; index++) {
			const result = await backend.action(
				api.applications.submitApplication,
				validToken
			);
			expect(result).toEqual({ status: "pending" });
		}

		const logs = logSpy.mock.calls.map((call) =>
			call.map(String).join(" ")
		);
		logSpy.mockRestore();
		expect(
			logs.filter((message) =>
				message.includes(`[already-active] ${appInput.email}`)
			)
		).toHaveLength(EMAIL_LIMIT_COUNT);
	});

	it("throttles a burst of reapply-after emails to one denied address, but still returns pending each time", async () => {
		process.env.RECAPTCHA_SECRET = "secret";
		passFetch();
		const backend = convexTest(schema, modules);
		registerRateLimiter(backend);
		await backend.run(async (context) =>
			context.db.insert("people", {
				firstName: "Ada",
				lastName: "",
				email: appInput.email,
				tier: "prospect",
				stage: "denied",
				stageSince: Date.now(),
				deniedAt: Date.now() - 1000,
			})
		);
		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

		// EMAIL_LIMIT_COUNT allowed, one more throttled — all return "pending".
		for (let index = 0; index <= EMAIL_LIMIT_COUNT; index++) {
			const result = await backend.action(
				api.applications.submitApplication,
				validToken
			);
			expect(result).toEqual({ status: "pending" });
		}

		const logs = logSpy.mock.calls.map((call) =>
			call.map(String).join(" ")
		);
		logSpy.mockRestore();
		expect(
			logs.filter((message) =>
				message.includes(`[reapply-after] ${appInput.email}`)
			)
		).toHaveLength(EMAIL_LIMIT_COUNT);
	});

	it("the global publicSubmit cap, checked after reCAPTCHA passes, answers pending, warns and writes nothing", async () => {
		process.env.RECAPTCHA_SECRET = "secret";
		passFetch();
		const backend = convexTest(schema, modules);
		registerRateLimiter(backend);
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		for (let index = 0; index < PUBLIC_SUBMIT_PER_HOUR; index++) {
			await backend.run((context) =>
				rateLimiter.limit(context, "publicSubmit")
			);
		}
		const result = await backend.action(
			api.applications.submitApplication,
			validToken
		);
		expect(result).toEqual({ status: "pending" });
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(warn).toHaveBeenCalledTimes(1);
		expect(String(warn.mock.calls[0][0])).toContain("publicSubmit");
		expect(
			await backend.run((context) => context.db.query("people").collect())
		).toHaveLength(0);
		warn.mockRestore();
	});

	it("a failed reCAPTCHA does not spend the global publicSubmit cap", async () => {
		process.env.RECAPTCHA_SECRET = "secret";
		stubRecaptcha({ success: false, action: "signup", score: 0 });
		const backend = convexTest(schema, modules);
		registerRateLimiter(backend);
		for (let index = 0; index < PUBLIC_SUBMIT_PER_HOUR - 1; index++) {
			await backend.run((context) =>
				rateLimiter.limit(context, "publicSubmit")
			);
		}
		await expect(
			backend.action(api.applications.submitApplication, validToken)
		).toBeRefusedAs("RecaptchaFailed");
		const { ok } = await backend.run((context) =>
			rateLimiter.limit(context, "publicSubmit")
		);
		expect(ok).toBe(true);
	});
});

describe("passesRecaptcha", () => {
	it("accepts a successful verification for the matching action above threshold", () => {
		expect(
			passesRecaptcha(
				{ success: true, action: "signup", score: 0.5 },
				"signup"
			)
		).toBe(true);
	});

	it("rejects a low score", () => {
		expect(
			passesRecaptcha(
				{ success: true, action: "signup", score: 0.4 },
				"signup"
			)
		).toBe(false);
	});

	it("rejects a mismatched action", () => {
		expect(
			passesRecaptcha(
				{ success: true, action: "login", score: 0.9 },
				"signup"
			)
		).toBe(false);
	});

	it("rejects an unsuccessful verification", () => {
		expect(
			passesRecaptcha(
				{ success: false, action: "signup", score: 0.9 },
				"signup"
			)
		).toBe(false);
	});
});

async function seedUnverified(backend: ReturnType<typeof convexTest>) {
	return backend.run((context) =>
		context.db.insert("people", {
			firstName: "Ada",
			lastName: "Lovelace",
			email: "ada@example.com",
			tier: "prospect",
			stage: "unverified",
			stageSince: Date.now(),
		})
	);
}

describe("confirmApplication", () => {
	it("confirmApplication verifies a valid token and schedules the received email", async () => {
		const backend = convexTest(schema, modules);
		const id = await seedUnverified(backend);
		await backend.run((context) =>
			issueToken(context, {
				token: "tok",
				purpose: "application",
				personId: id,
				ttlMs: 1000,
			})
		);
		const result = await backend.action(
			api.applications.confirmApplication,
			{
				token: "tok",
			}
		);
		expect(result.status).toBe("verified");
		const row = await backend.run((context) => context.db.get(id));
		expect(row?.verifiedAt).toBeTypeOf("number");
		expect(row?.stage).toBe("verified");
		const emails = await activityFor(backend, id, "person.email");
		expect(
			emails.some(
				(row) =>
					row.details.type === "email" &&
					row.details.template === "applicationReceived"
			)
		).toBe(true);
		// The audit row alone doesn't prove the RIGHT function was scheduled:
		// convex-test never executes a scheduled action, so the only way to
		// catch the wrong email being wired to VERIFY_EMAIL's effect is to read
		// `_scheduled_functions` directly (see `convex/lifecycle.test.ts`).
		const jobs = await backend.run((context) =>
			context.db.system.query("_scheduled_functions").collect()
		);
		expect(jobs).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					name: "notifications:sendApplicationReceivedEmail",
					args: [{ email: "ada@example.com" }],
				}),
				expect.objectContaining({
					name: "notify/dispatch:run",
					args: [expect.objectContaining({ kind: "newApplication" })],
				}),
			])
		);
	});

	it("a stranger's re-application for a former member changes nothing until confirmed", async () => {
		const backend = convexTest(schema, modules);
		registerRateLimiter(backend);
		const formerId = await backend.run((context) =>
			context.db.insert("people", {
				...seed,
				email: "former@example.com",
				tier: "former",
				stage: "active",
				firstName: "Old",
				phone: "+1 555 0101",
				verifiedAt: 1,
			})
		);
		await backend.mutation(internal.applications.insertApplication, {
			...VALID_INPUT,
			email: "former@example.com",
			firstName: "Imposter",
			phone: "+1 555 0102",
			token: "tok1",
		});
		const person = (await backend.run((context) =>
			context.db.get(formerId)
		))!;
		expect(person.firstName).toBe("Old");
		expect(person.phone).toBe("+1 555 0101");
		expect(person.tier).toBe("former");
		expect(person.verifiedAt).toBe(1);
		const rows = await backend.run((context) =>
			context.db.query("confirmTokens").collect()
		);
		expect(rows).toHaveLength(1);
		expect(rows[0].payload?.firstName).toBe("Imposter");
		expect(
			await backend.run((context) =>
				context.db.query("activityLog").collect()
			)
		).toHaveLength(0);

		const result = await backend.mutation(
			internal.applications.confirmApplicationByToken,
			{ token: "tok1" }
		);
		expect(result.status).toBe("verified");
		const after = (await backend.run((context) =>
			context.db.get(formerId)
		))!;
		expect(after.firstName).toBe("Imposter");
		expect(after.tier).toBe("prospect");
		expect(after.stage).toBe("verified");
		const transitions = await backend.run((context) =>
			context.db.query("activityLog").collect()
		);
		expect(
			transitions.flatMap((row) =>
				row.kind === "person.transition" &&
				row.details.type === "transition"
					? [row.details.event]
					: []
			)
		).toEqual(["REAPPLY", "VERIFY_EMAIL"]);
		// The staged submit is logged only now, by the owner's confirm.
		const submitted = await activityFor(
			backend,
			formerId,
			"application.submitted"
		);
		expect(submitted.map((row) => activityRowShape(row))).toEqual([
			{
				kind: "application.submitted",
				actor: "person",
				actorId: formerId,
				personId: formerId,
				entity: undefined,
				related: undefined,
				label: undefined,
				details: { type: "none" },
			},
		]);
	});

	it("a staged re-application that blanks the phone clears the stored phone on confirm", async () => {
		const backend = convexTest(schema, modules);
		registerRateLimiter(backend);
		const formerId = await backend.run((context) =>
			context.db.insert("people", {
				...seed,
				email: "former@example.com",
				tier: "former",
				stage: "active",
				phone: "+1 555 0101",
				verifiedAt: 1,
			})
		);
		await backend.mutation(internal.applications.insertApplication, {
			...VALID_INPUT,
			email: "former@example.com",
			phone: "  ",
			token: "tok-blank",
		});
		const staged = await backend.run((context) =>
			context.db.query("confirmTokens").collect()
		);
		expect(staged).toHaveLength(1);
		expect(staged[0].payload?.phone).toBeNull();

		await backend.mutation(
			internal.applications.confirmApplicationByToken,
			{ token: "tok-blank" }
		);
		const after = (await backend.run((context) =>
			context.db.get(formerId)
		))!;
		expect("phone" in after).toBe(false);
	});

	it("a staged token redeemed after the person became active is invalid and changes nothing", async () => {
		const backend = convexTest(schema, modules);
		registerRateLimiter(backend);
		const id = await backend.run((context) =>
			context.db.insert("people", {
				...seed,
				email: "former@example.com",
				tier: "former",
				stage: "active",
				firstName: "Old",
				verifiedAt: 1,
			})
		);
		await backend.mutation(internal.applications.insertApplication, {
			...VALID_INPUT,
			email: "former@example.com",
			firstName: "Staged",
			token: "tok1",
		});
		await backend.run((context) =>
			context.db.patch(id, { tier: "member", stage: "active" })
		);
		const before = await backend.run((context) => context.db.get(id));
		const result = await backend.mutation(
			internal.applications.confirmApplicationByToken,
			{ token: "tok1" }
		);
		expect(result.status).toBe("invalid");
		expect(await backend.run((context) => context.db.get(id))).toEqual(
			before
		);
		expect(await activityFor(backend, id)).toHaveLength(0);
	});

	it("an own unverified row is still overwritten at re-submit", async () => {
		const backend = convexTest(schema, modules);
		const id = await backend.run((context) =>
			context.db.insert("people", { ...seed, firstName: "Draft" })
		);
		await backend.mutation(internal.applications.insertApplication, {
			...VALID_INPUT,
			firstName: "Final",
			token: "tok1",
		});
		expect(
			(await backend.run((context) => context.db.get(id)))!.firstName
		).toBe("Final");
	});

	it("submitApplication answers pending for every outcome", async () => {
		const backend = convexTest(schema, modules);
		registerRateLimiter(backend);
		vi.stubEnv("RECAPTCHA_SECRET", "s");
		stubRecaptcha({ success: true, action: "signup", score: 0.9 });
		await backend.run((context) =>
			context.db.insert("people", {
				...seed,
				email: "member@example.com",
				tier: "member",
				stage: "active",
				verifiedAt: 1,
			})
		);
		const result = await backend.action(
			api.applications.submitApplication,
			{
				...VALID_INPUT,
				email: "member@example.com",
				token: "captcha",
			}
		);
		expect(result).toEqual({ status: "pending" });
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	});

	it("a migrated application token carrying an event records attendance on confirm, unless the event is over", async () => {
		const backend = convexTest(schema, modules);
		const liveEvent = await seedEvent(backend);
		const endedEvent = await backend.run(async (context) => {
			const live = await context.db.get(liveEvent);
			return context.db.insert("events", {
				name: "Past",
				startsAt: 0,
				endsAt: 1,
				startsAtLocal: "1970-01-01T01:00:00+01:00[Europe/Zurich]",
				endsAtLocal: "1970-01-01T01:00:00+01:00[Europe/Zurich]",
				...(live?.createdBy !== undefined && {
					createdBy: live.createdBy,
				}),
				createdAt: 0,
			});
		});
		async function confirmWith(email: string, eventId: typeof liveEvent) {
			const id = await backend.run((context) =>
				context.db.insert("people", { ...seed, email })
			);
			const tokenHash = await hashConfirmToken(`tok-${email}`);
			await backend.run((context) =>
				context.db.insert("confirmTokens", {
					tokenHash,
					purpose: "application",
					personId: id,
					eventId,
					expiresAt: Date.now() + 60_000,
				})
			);
			const result = await backend.mutation(
				internal.applications.confirmApplicationByToken,
				{ token: `tok-${email}` }
			);
			expect(result.status).toBe("verified");
			return backend.run((context) =>
				context.db
					.query("eventAttendance")
					.withIndex("by_person", (range) => range.eq("personId", id))
					.collect()
			);
		}
		const live = await confirmWith("live@example.com", liveEvent);
		expect(live.map((attendance) => attendance.eventId)).toEqual([
			liveEvent,
		]);
		expect(await confirmWith("late@example.com", endedEvent)).toHaveLength(
			0
		);
	});

	it("confirm says already on a second click and expired after the TTL", async () => {
		const backend = convexTest(schema, modules);
		const id = await seedUnverified(backend);
		await backend.run((context) =>
			issueToken(context, {
				token: "t1",
				purpose: "application",
				personId: id,
				ttlMs: 1000,
			})
		);
		async function confirmStatus(token: string) {
			const confirmed = await backend.mutation(
				internal.applications.confirmApplicationByToken,
				{ token }
			);
			return confirmed.status;
		}
		expect(await confirmStatus("t1")).toBe("verified");
		expect(await confirmStatus("t1")).toBe("already");
		await backend.run((context) =>
			issueToken(context, {
				token: "t2",
				purpose: "application",
				personId: id,
				ttlMs: -1,
			})
		);
		expect(await confirmStatus("t2")).toBe("expired");
		expect(await confirmStatus("zz")).toBe("invalid");
		const person = await backend.run((context) => context.db.get(id));
		expect(person?.stage).toBe("verified");
	});
});

async function seedApprovalPerson(
	backend: ReturnType<typeof convexTest>,
	tier: "guest" | "member"
) {
	return backend.run(async (context) =>
		context.db.insert("people", {
			email: "ada@example.com",
			firstName: "Ada",
			lastName: "Lovelace",
			tier,
			stage: "onboarding",
			stageSince: Date.now(),
			...(tier === "guest"
				? {
						accessFrom: Date.now(),
						accessUntil: Date.now() + 86_400_000,
					}
				: {}),
		})
	);
}

// Pins Task 16 Step 6b: `sendApprovalEmail` used to read `person.type`, which
// is "applicant" for every fresh sign-up, so from this commit until Task 24
// every approved guest got the MEMBER email unless the tier branch was fixed.
// convex-test never runs a scheduled action on its own (see the
// `_scheduled_functions` note above), so the only way to prove the branch
// itself — not just that SOMETHING got scheduled — is to invoke the action
// body directly and read its devLog fallback (no RESEND_API_KEY in tests).
describe("sendApprovalEmail (tier branching)", () => {
	it("sends the guest variant for a guest-tier person", async () => {
		const backend = convexTest(schema, modules);
		await seedApprovalPerson(backend, "guest");
		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
		await backend.action(internal.notifications.sendApprovalEmail, {
			email: "ada@example.com",
		});
		const logs = logSpy.mock.calls.map((call) =>
			call.map(String).join(" ")
		);
		logSpy.mockRestore();
		expect(
			logs.some((message) => message.includes("[approval-guest]"))
		).toBe(true);
		expect(
			logs.some((message) => message.includes("[approval-member]"))
		).toBe(false);
	});

	it("sends the member variant for a member-tier person", async () => {
		const backend = convexTest(schema, modules);
		await seedApprovalPerson(backend, "member");
		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
		await backend.action(internal.notifications.sendApprovalEmail, {
			email: "ada@example.com",
		});
		const logs = logSpy.mock.calls.map((call) =>
			call.map(String).join(" ")
		);
		logSpy.mockRestore();
		expect(
			logs.some((message) => message.includes("[approval-member]"))
		).toBe(true);
		expect(
			logs.some((message) => message.includes("[approval-guest]"))
		).toBe(false);
	});

	it("sends nothing for a board-tier person", async () => {
		const backend = convexTest(schema, modules);
		await backend.run(async (context) =>
			context.db.insert("people", {
				email: "boss@example.com",
				firstName: "Boss",
				lastName: "",
				tier: "board",
				stage: "active",
				stageSince: Date.now(),
			})
		);
		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
		await backend.action(internal.notifications.sendApprovalEmail, {
			email: "boss@example.com",
		});
		const logs = logSpy.mock.calls.map((call) =>
			call.map(String).join(" ")
		);
		logSpy.mockRestore();
		expect(
			logs.some((message) => message.includes("[approval-guest]"))
		).toBe(false);
		expect(
			logs.some((message) => message.includes("[approval-member]"))
		).toBe(false);
	});
});

async function seedProspect(backend: ReturnType<typeof convexTest>) {
	return backend.run(async (context) =>
		context.db.insert("people", {
			email: "ada@example.com",
			firstName: "Ada",
			lastName: "Lovelace",
			tier: "prospect",
			stage: "verified",
			stageSince: Date.now(),
			vertical: ["ai", "healthtech"],
			venture: { name: "Engine Co" },
			board: { notes: "Promising" },
		})
	);
}

/** The single-field edits logged for one person, with the actor on each. */
async function fieldEdits(backend: TestConvex<typeof schema>, id: string) {
	const rows = await activityFor(backend, id, "person.field_edit");
	return rows.flatMap((row) =>
		row.details.type === "fieldEdit"
			? [{ ...row.details, actorId: row.actorId }]
			: []
	);
}

// Pins Task 16's `people.update` — the single board field editor that replaced
// `applications.update` (venture/notes fields) alongside the profile fields.
async function seedSessions(
	backend: TestConvex<typeof schema>,
	userId: string
) {
	for (const token of ["first", "second"])
		await backend.mutation(components.betterAuth.adapter.create, {
			input: {
				model: "session",
				data: {
					token: `${userId}-${token}`,
					userId,
					expiresAt: Date.now() + 1e9,
					createdAt: 1,
					updatedAt: 1,
				},
			},
		});
}

async function sessionCount(
	backend: TestConvex<typeof schema>,
	userId: string
): Promise<number> {
	const { page } = (await backend.query(
		components.betterAuth.adapter.findMany,
		{
			model: "session",
			where: [{ field: "userId", value: userId }],
			paginationOpts: { cursor: null, numItems: 100 },
		}
	)) as { page: unknown[] };
	return page.length;
}

describe("people.update", () => {
	it("logs a top-level field edit with its before and after value", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await seedProspect(backend);

		await board.mutation(api.people.update, { id, firstName: "Augusta" });

		const person = await backend.run(async (context) => context.db.get(id));
		expect(person?.firstName).toBe("Augusta");
		const edits = await fieldEdits(backend, id);
		expect(edits).toMatchObject([
			{ field: "firstName", before: "Ada", after: "Augusta" },
		]);
	});

	it("logs a venture.* field edit under its dotted name", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await seedProspect(backend);

		await board.mutation(api.people.update, {
			id,
			ventureName: "Analytical Engines Inc",
		});

		const person = await backend.run(async (context) => context.db.get(id));
		expect(person?.venture?.name).toBe("Analytical Engines Inc");
		// Nested fields are logged by name only: no before or after values.
		const edits = await fieldEdits(backend, id);
		expect(edits).toEqual([
			expect.objectContaining({ field: "venture.name" }),
		]);
		expect(edits[0]).not.toHaveProperty("before");
		expect(edits[0]).not.toHaveProperty("after");
	});

	it("addNote appends an attributed note to the thread, crediting the actor", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await seedProspect(backend);

		await board.mutation(api.people.addNote, {
			id,
			text: "Even more promising",
		});

		const person = await backend.run(async (context) => context.db.get(id));
		const log = person?.board?.noteLog ?? [];
		expect(log).toHaveLength(1);
		expect(log[0]).toMatchObject({ text: "Even more promising" });
		// The acting board member is attached automatically — no manual "[name]:".
		expect(log[0].authorId).toBeDefined();
	});

	it("addNote ignores a blank note rather than storing it", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await seedProspect(backend);

		await board.mutation(api.people.addNote, { id, text: "   " });

		const person = await backend.run(async (context) => context.db.get(id));
		expect(person?.board?.noteLog ?? []).toHaveLength(0);
	});

	it("does not record a spurious edit when the value is unchanged", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await seedProspect(backend);

		await board.mutation(api.people.update, { id, firstName: "Ada" });

		const person = await backend.run(async (context) => context.db.get(id));
		expect(person?.firstName).toBe("Ada");
		expect(await fieldEdits(backend, id)).toHaveLength(0);
	});

	it("does not record a spurious edit when re-saving the same verticals (array field)", async () => {
		// `logFieldEdit` compares with `===`; a fresh array of the exact same
		// values is never `===` the stored one, so without a shallow compare in
		// `update` this would log a `field_edit` row on every save that leaves
		// the board's vertical selection untouched.
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await seedProspect(backend);

		await board.mutation(api.people.update, {
			id,
			vertical: ["ai", "healthtech"],
		});

		const person = await backend.run(async (context) => context.db.get(id));
		expect(person?.vertical).toEqual(["ai", "healthtech"]);
		expect(await fieldEdits(backend, id)).toHaveLength(0);
	});

	it("rejects an email edit that collides with another person's email", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await seedProspect(backend);
		await backend.run(async (context) =>
			context.db.insert("people", {
				email: "grace@example.com",
				firstName: "Grace",
				lastName: "Hopper",
				tier: "prospect",
				stage: "unverified",
				stageSince: Date.now(),
			})
		);

		// A ConvexError, so the code survives production's redaction.
		const refusal: unknown = await board
			.mutation(api.people.update, { id, email: "Grace@Example.com" })
			.catch((err: unknown) => err);
		expect(refusal).toBeInstanceOf(ConvexError);
		expect((refusal as ConvexError<{ code: string }>).data.code).toBe(
			"EmailInUse"
		);

		const person = await backend.run(async (context) => context.db.get(id));
		expect(person?.email).toBe("ada@example.com");
	});

	it("rejects an empty or malformed email, keeping the old one", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await seedProspect(backend);

		for (const email of ["", "  ", "ada@example", "ada example.com"]) {
			const refusal: unknown = await board
				.mutation(api.people.update, { id, email })
				.catch((err: unknown) => err);
			expect(refusal).toBeInstanceOf(ConvexError);
			expect((refusal as ConvexError<{ code: string }>).data.code).toBe(
				"InvalidEmail"
			);
		}

		const person = await backend.run(async (context) => context.db.get(id));
		expect(person?.email).toBe("ada@example.com");
	});

	it("re-saves a row whose stored email is legacy garbage when the email is unchanged", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await seedProspect(backend);
		const legacy = "undefined / pwnkit labs / dreamlabs";
		await backend.run(async (context) =>
			context.db.patch(id, { email: legacy })
		);

		await board.mutation(api.people.update, {
			id,
			email: legacy,
			firstName: "Augusta",
		});

		const person = await backend.run(async (context) => context.db.get(id));
		expect(person?.email).toBe(legacy);
		expect(person?.firstName).toBe("Augusta");

		// A CHANGED malformed email is still refused.
		const refusal: unknown = await board
			.mutation(api.people.update, { id, email: "still garbage" })
			.catch((err: unknown) => err);
		expect((refusal as ConvexError<{ code: string }>).data.code).toBe(
			"InvalidEmail"
		);
	});

	it("re-saves a legacy capitalized garbage email without validating or rewriting it", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await seedProspect(backend);
		const legacy = "Undefined / Pwnkit Labs";
		await backend.run(async (context) =>
			context.db.patch(id, { email: legacy })
		);

		await board.mutation(api.people.update, {
			id,
			email: legacy,
			firstName: "Augusta",
		});

		const person = await backend.run(async (context) => context.db.get(id));
		expect(person?.email).toBe(legacy);
		expect(person?.firstName).toBe("Augusta");
	});

	it("an email edit applies at once, lowercased, logs it, and tells the old address", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await seedProspect(backend);

		let result: unknown;
		await runAndCollectLogs(backend, async () => {
			result = await board.mutation(api.people.update, {
				id,
				email: "Ada.New@Example.com",
			});
		});

		expect(result).toBeNull();
		const person = await backend.run(async (context) => context.db.get(id));
		expect(person?.email).toBe("ada.new@example.com");
		expect(await fieldEdits(backend, id)).toMatchObject([
			{
				field: "email",
				before: "ada@example.com",
				after: "ada.new@example.com",
				actorId: board.id,
			},
		]);
		const jobs = await backend.run((context) =>
			context.db.system.query("_scheduled_functions").collect()
		);
		expect(jobs).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					name: "people:sendEmailChangedNotice",
					args: [
						{
							oldEmail: "ada@example.com",
							newEmail: "ada.new@example.com",
						},
					],
				}),
			])
		);
		expect(
			await backend.run((context) =>
				context.db.query("confirmTokens").collect()
			)
		).toEqual([]);
	});

	it("an email edit renames the person's login", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await someoneIn("board").signsInTo(backend);
		const id = await seedProspect(backend);
		const userId = await seedLogin(backend, "ada@example.com");
		await backend.run((context) =>
			context.db.patch(id, { authUserId: userId })
		);

		await runAndCollectLogs(backend, () =>
			board.mutation(api.people.update, {
				id,
				email: "ada.new@example.com",
			})
		);

		expect(await loginEmail(backend, userId)).toBe("ada.new@example.com");
	});

	it("an email edit removes a stray login on the new address", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await someoneIn("board").signsInTo(backend);
		const id = await seedProspect(backend);
		const userId = await seedLogin(backend, "ada@example.com");
		const strayId = await seedLogin(backend, "ada.new@example.com");
		await backend.run((context) =>
			context.db.patch(id, { authUserId: userId })
		);

		await runAndCollectLogs(backend, () =>
			board.mutation(api.people.update, {
				id,
				email: "ada.new@example.com",
			})
		);

		expect(await loginEmail(backend, strayId)).toBeNull();
		expect(await loginEmail(backend, userId)).toBe("ada.new@example.com");
	});

	it("an email edit clears a login link whose login no longer exists", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await someoneIn("board").signsInTo(backend);
		const id = await seedProspect(backend);
		const goneId = await seedLogin(backend, "ada@example.com");
		await backend.run((context) =>
			context.db.patch(id, { authUserId: goneId })
		);
		await backend.mutation(components.betterAuth.adapter.deleteOne, {
			input: { model: "user", where: [{ field: "_id", value: goneId }] },
		});

		await runAndCollectLogs(backend, () =>
			board.mutation(api.people.update, {
				id,
				email: "ada.new@example.com",
			})
		);

		const person = await backend.run((context) => context.db.get(id));
		expect(person?.email).toBe("ada.new@example.com");
		expect(person?.authUserId).toBeUndefined();
	});

	it("an unlinked person's email edit touches no login", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await someoneIn("board").signsInTo(backend);
		const id = await seedProspect(backend);
		const otherId = await seedLogin(backend, "ada@example.com");

		await runAndCollectLogs(backend, () =>
			board.mutation(api.people.update, {
				id,
				email: "ada.new@example.com",
			})
		);

		expect(await loginEmail(backend, otherId)).toBe("ada@example.com");
	});

	it("an email edit signs the person out everywhere", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await someoneIn("board").signsInTo(backend);
		const id = await seedProspect(backend);
		const userId = await seedLogin(backend, "ada@example.com");
		await backend.run((context) =>
			context.db.patch(id, { authUserId: userId })
		);
		await seedSessions(backend, userId);
		expect(await sessionCount(backend, userId)).toBe(2);

		await runAndCollectLogs(backend, () =>
			board.mutation(api.people.update, {
				id,
				email: "ada.new@example.com",
			})
		);

		expect(await sessionCount(backend, userId)).toBe(0);
		expect(await loginEmail(backend, userId)).toBe("ada.new@example.com");
	});

	it("an edit that keeps the email keeps the sessions", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const board = await someoneIn("board").signsInTo(backend);
		const id = await seedProspect(backend);
		const userId = await seedLogin(backend, "ada@example.com");
		await backend.run((context) =>
			context.db.patch(id, { authUserId: userId })
		);
		await seedSessions(backend, userId);

		await runAndCollectLogs(backend, () =>
			board.mutation(api.people.update, { id, firstName: "Augusta" })
		);

		expect(await sessionCount(backend, userId)).toBe(2);
	});

	it("refuses a non-board email change: nothing changes, no mail", async () => {
		const backend = convexTest(schema, modules);
		await backend.run((context) =>
			context.db.insert("people", {
				email: "mia@example.com",
				firstName: "Mia",
				lastName: "",
				tier: "member",
				stage: "active",
				stageSince: Date.now(),
			})
		);
		const asMember = backend.withIdentity({ email: "mia@example.com" });
		const id = await seedProspect(backend);

		await expect(
			asMember.mutation(api.people.update, {
				id,
				email: "ada.new@example.com",
			})
		).toBeRefusedAs("Forbidden");

		const jobs = await backend.run((context) =>
			context.db.system.query("_scheduled_functions").collect()
		);
		expect(jobs).toHaveLength(0);
		const person = await backend.run(async (context) => context.db.get(id));
		expect(person?.email).toBe("ada@example.com");
	});

	it("applies the other fields of an update that also changes the email", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await seedProspect(backend);

		await runAndCollectLogs(backend, () =>
			board.mutation(api.people.update, {
				id,
				email: "augusta@example.com",
				firstName: "Augusta",
			})
		);

		const person = await backend.run(async (context) => context.db.get(id));
		expect(person?.firstName).toBe("Augusta");
		expect(person?.email).toBe("augusta@example.com");
	});

	it("returns null when the email is not changed", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await seedProspect(backend);

		const result = await board.mutation(api.people.update, {
			id,
			email: "ADA@example.com",
			firstName: "Augusta",
		});

		expect(result).toBeNull();
		expect(await fieldEdits(backend, id)).toMatchObject([
			{ field: "firstName" },
		]);
	});
});

async function seedVerifiedProspect(
	backend: TestConvex<typeof schema>,
	email: string
) {
	return backend.run(async (context) =>
		context.db.insert("people", {
			email,
			firstName: "Ada",
			lastName: "Lovelace",
			tier: "prospect",
			stage: "verified",
			stageSince: Date.now(),
			verifiedAt: Date.now(),
		})
	);
}

async function seedApplicant(backend: TestConvex<typeof schema>) {
	return seedVerifiedProspect(backend, "ada@example.com");
}

const BOARD_EMAIL = "boss@example.com";

/** A board member, the person the CLI calls below run as. */
async function seedBoard(backend: ReturnType<typeof convexTest>) {
	await someoneIn("board", { email: BOARD_EMAIL }).signsInTo(backend);
}

function asCli(backend: TestConvex<typeof schema>) {
	return backend.withIdentity({
		email: BOARD_EMAIL,
		client: "cli",
		sessionId: "s1",
	});
}

describe("applications.decide and decideMany from the CLI", () => {
	const SITE = "https://app.example.com";

	beforeEach(() => {
		vi.stubEnv("SITE_URL", SITE);
	});

	it("refuses an approval request for decide when blockDoor is true", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		await seedBoard(backend);
		const id = await seedApplicant(backend);
		await expect(
			asCli(backend).mutation(api.cli.approvals.request, {
				items: [
					{
						command: "applications.decide",
						args: {
							personId: String(id),
							decision: { kind: "guest", blockDoor: true },
						},
					},
				],
			})
		).rejects.toThrow(cliMessages.CliNotExposed);
	});

	it("refuses an approval request for decideMany when blockDoor is true", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		await seedBoard(backend);
		const id = await seedApplicant(backend);
		await expect(
			asCli(backend).mutation(api.cli.approvals.request, {
				items: [
					{
						command: "applications.decide-many",
						args: {
							personIds: [String(id)],
							decision: { kind: "guest", blockDoor: true },
						},
					},
				],
			})
		).rejects.toThrow(cliMessages.CliNotExposed);
	});

	it("accepts an approval request for decide when blockDoor is false", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		await seedBoard(backend);
		const id = await seedApplicant(backend);
		const result = await asCli(backend).mutation(
			api.cli.approvals.request,
			{
				items: [
					{
						command: "applications.decide",
						args: {
							personId: String(id),
							decision: { kind: "guest", blockDoor: false },
						},
					},
				],
			}
		);
		expect(result.id).toBeDefined();
	});

	it("refuses a decide call from the CLI when blockDoor is true", async () => {
		const backend = convexTest(schema, modules);
		await seedBoard(backend);
		const id = await seedApplicant(backend);
		await expect(
			asCli(backend).mutation(api.applications.decide, {
				personId: id,
				decision: { kind: "guest", blockDoor: true },
			})
		).rejects.toThrow(cliMessages.CliNotExposed);
	});

	it("refuses a decideMany call from the CLI when blockDoor is true", async () => {
		const backend = convexTest(schema, modules);
		await seedBoard(backend);
		const id = await seedApplicant(backend);
		await expect(
			asCli(backend).mutation(api.applications.decideMany, {
				personIds: [id],
				decision: { kind: "guest", blockDoor: true },
			})
		).rejects.toThrow(cliMessages.CliNotExposed);
	});

	it.each([
		{
			name: "blockDoor false",
			decision: { kind: "guest", blockDoor: false },
		},
		{ name: "blockDoor absent", decision: { kind: "guest" } },
	] as const)(
		"still needs an approval for decide from the CLI with $name",
		async ({ decision }) => {
			const backend = convexTest(schema, modules);
			await seedBoard(backend);
			const id = await seedApplicant(backend);
			await expect(
				asCli(backend).mutation(api.applications.decide, {
					personId: id,
					decision,
				})
			).rejects.toThrow(cliMessages.CliApprovalRequired);
		}
	);
});

describe("application activity log", () => {
	it("insertApplication logs one application.submitted row with the applicant as actor", async () => {
		const backend = convexTest(schema, modules);
		const id = await backend.mutation(
			internal.applications.insertApplication,
			{ ...appInput, token: TOKEN }
		);
		const rows = await activityFor(backend, id, "application.submitted");
		expect(rows.map((row) => activityRowShape(row))).toEqual([
			{
				kind: "application.submitted",
				actor: "person",
				actorId: id,
				personId: id,
				entity: undefined,
				related: undefined,
				label: undefined,
				details: { type: "none" },
			},
		]);
	});

	it("confirmApplication logs one application.confirmed row with the applicant as actor", async () => {
		const backend = convexTest(schema, modules);
		const id = await seedUnverified(backend);
		await backend.run((context) =>
			issueToken(context, {
				token: "tok",
				purpose: "application",
				personId: id,
				ttlMs: 1000,
			})
		);
		await backend.action(api.applications.confirmApplication, {
			token: "tok",
		});
		const rows = await activityFor(backend, id, "application.confirmed");
		expect(rows.map((row) => activityRowShape(row))).toEqual([
			{
				kind: "application.confirmed",
				actor: "person",
				actorId: id,
				personId: id,
				entity: undefined,
				related: undefined,
				label: undefined,
				details: { type: "none" },
			},
		]);
	});

	it("decide logs one person.transition row naming the decision, with the board member as actor", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await seedVerifiedProspect(backend, "ada@example.com");
		await board.mutation(api.applications.decide, {
			personId: id,
			decision: { kind: "deny" },
		});
		const rows = await decisionRows(backend, id, "DENY");
		expect(rows.map((row) => [row.actorId, row.details])).toEqual([
			[
				board.id,
				expect.objectContaining({ type: "transition", event: "DENY" }),
			],
		]);
	});

	it("decideMany logs one person.transition row per applicant", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const first = await seedVerifiedProspect(backend, "ada@example.com");
		const second = await seedVerifiedProspect(backend, "grace@example.com");
		await board.mutation(api.applications.decideMany, {
			personIds: [first, second],
			decision: { kind: "deny" },
		});
		for (const id of [first, second]) {
			const rows = await decisionRows(backend, id, "DENY");
			expect(rows.map((row) => row.actorId)).toEqual([board.id]);
		}
	});

	it("undeny logs one UNDENY transition, and a refused decision writes no row", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await seedVerifiedProspect(backend, "ada@example.com");
		await board.mutation(api.applications.decide, {
			personId: id,
			decision: { kind: "deny" },
		});
		await board.mutation(api.applications.undeny, { personId: id });
		const rows = await decisionRows(backend, id, "UNDENY");
		expect(rows.map((row) => row.actorId)).toEqual([board.id]);

		// A refused decision (a board member is not a prospect) writes no row.
		await expect(
			board.mutation(api.applications.decide, {
				personId: board.id,
				decision: { kind: "deny" },
			})
		).rejects.toThrow();
		expect(await decisionRows(backend, board.id, "DENY")).toHaveLength(0);
	});
});
