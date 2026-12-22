import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { activityRowShape } from "../test-stubs/activityRowShape.ts";
import { withAuthComponents } from "../test-stubs/authComponents.ts";
import { loginEmail, seedLogin } from "../test-stubs/logins.ts";

import { components, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { logActivity } from "./lib/activity/log.ts";
import { issueToken } from "./lib/confirmToken.ts";
import { parseConfigXml } from "./lib/tv/configXml.ts";
import { BATCH_SIZE, PURGE_WRITE_BUDGET } from "./purge.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");
const DAY = 86_400_000;

/** A test deployment with the auth and rate-limit components erasure reaches. */
function setup() {
	return withAuthComponents(convexTest(schema, modules));
}

describe("purgeUnverified", () => {
	it("deletes the purged prospect's personState row and leaves others", async () => {
		const backend = convexTest(schema, modules);
		const [goneId, stayId] = await backend.run(async (context) => {
			const gone = await context.db.insert("people", {
				email: "stale2@example.com",
				firstName: "Stale",
				lastName: "Two",
				tier: "prospect",
				stage: "unverified",
				stageSince: Date.now(),
			});
			await issueToken(context, {
				token: "stale2",
				purpose: "application",
				personId: gone,
				ttlMs: -DAY,
			});
			const stay = await context.db.insert("people", {
				email: "stay2@example.com",
				firstName: "Stay",
				lastName: "Two",
				tier: "member",
				stage: "active",
				stageSince: Date.now(),
			});
			await context.db.insert("personState", {
				personId: gone,
				lastPath: "/tasks",
			});
			await context.db.insert("personState", {
				personId: stay,
				lastPath: "/community",
			});
			return [gone, stay];
		});
		await backend.mutation(internal.purge.purgeUnverified, {});
		expect(
			await backend.run((context) => context.db.get(goneId))
		).toBeNull();
		const rows = await backend.run((context) =>
			context.db.query("personState").collect()
		);
		expect(rows.map((row) => row.personId)).toEqual([stayId]);
	});

	it("deletes an unverified prospect whose token expired, with its audit rows, and logs the count", async () => {
		const backend = convexTest(schema, modules);
		const id = await backend.run(async (context) => {
			const personId = await context.db.insert("people", {
				email: "stale@example.com",
				firstName: "Stale",
				lastName: "Prospect",
				tier: "prospect",
				stage: "unverified",
				stageSince: Date.now(),
			});
			await issueToken(context, {
				token: "stale",
				purpose: "application",
				personId,
				ttlMs: -DAY,
			});
			await context.db.insert("personEvents", {
				personId,
				at: Date.now(),
				kind: "transition",
				// "SUBMIT" is not in ALL_EVENTS and never will be — a sign-up
				// CREATES the row already in prospect.unverified, so the machine has
				// no edge for it. It exists only as a synthesised history label the
				// one-time migration to the machine wrote for rows that predated it,
				// and `personEvents.event` is a plain `v.string()`, so this fixture
				// is exactly what that migration produced. Do not "fix" it to a real
				// event.
				event: "SUBMIT",
				to: "prospect.unverified",
			});
			return personId;
		});

		const purged = await backend.mutation(
			internal.purge.purgeUnverified,
			{}
		);
		expect(purged.count).toBe(1);
		expect(
			await backend.run(async (context) => context.db.get(id))
		).toBeNull();
		expect(
			await backend.run(async (context) =>
				context.db.query("personEvents").collect()
			)
		).toHaveLength(0);
		const log = await backend.run(async (context) =>
			context.db.query("purgeLog").collect()
		);
		expect(log).toHaveLength(1);
		expect(log[0].count).toBe(1);
	});

	it("keeps unverified prospects inside the token window", async () => {
		const backend = convexTest(schema, modules);
		await backend.run(async (context) => {
			const personId = await context.db.insert("people", {
				email: "fresh@example.com",
				firstName: "Fresh",
				lastName: "Prospect",
				tier: "prospect",
				stage: "unverified",
				stageSince: Date.now(),
			});
			await issueToken(context, {
				token: "fresh",
				purpose: "application",
				personId,
				ttlMs: DAY,
			});
		});

		const purged = await backend.mutation(
			internal.purge.purgeUnverified,
			{}
		);
		expect(purged.count).toBe(0);
		expect(
			await backend.run(async (context) =>
				context.db.query("people").collect()
			)
		).toHaveLength(1);
	});

	it("never touches verified prospects or any other tier", async () => {
		const backend = convexTest(schema, modules);
		await backend.run(async (context) => {
			await context.db.insert("people", {
				email: "verified@example.com",
				firstName: "V",
				lastName: "P",
				tier: "prospect",
				stage: "verified",
				stageSince: Date.now(),
			});
			await context.db.insert("people", {
				email: "member@example.com",
				firstName: "M",
				lastName: "M",
				tier: "member",
				stage: "active",
				stageSince: Date.now(),
			});
		});

		const purged = await backend.mutation(
			internal.purge.purgeUnverified,
			{}
		);
		expect(purged.count).toBe(0);
		expect(
			await backend.run(async (context) =>
				context.db.query("people").collect()
			)
		).toHaveLength(2);
	});

	it("writes a purgeLog row even on a run that deletes nothing", async () => {
		// The log is how a broken verification email surfaces: a run of 0 next to
		// a run of 40 is only readable if every run is recorded.
		const backend = convexTest(schema, modules);
		await backend.mutation(internal.purge.purgeUnverified, {});
		expect(
			await backend.run(async (context) =>
				context.db.query("purgeLog").collect()
			)
		).toHaveLength(1);
	});

	it("caps a single run at BATCH_SIZE and leaves the rest for the next night", async () => {
		// The sign-up form is public and unauthenticated, so a bot spike can put
		// far more abandoned rows in front of the purge than fit in one Convex
		// transaction. A run over the cap must delete exactly BATCH_SIZE and
		// leave the remainder for the next run to pick up — not read the whole
		// backlog and abort with nothing purged.
		const EXTRA = 3;
		const backend = convexTest(schema, modules);
		await backend.run(async (context) => {
			for (let index = 0; index < BATCH_SIZE + EXTRA; index++) {
				await context.db.insert("people", {
					email: `stale-${String(index)}@example.com`,
					firstName: "Stale",
					lastName: String(index),
					tier: "prospect",
					stage: "unverified",
					stageSince: Date.now(),
				});
			}
		});

		const first = await backend.mutation(
			internal.purge.purgeUnverified,
			{}
		);
		expect(first.count).toBe(BATCH_SIZE);
		expect(
			await backend.run(async (context) =>
				context.db.query("people").collect()
			)
		).toHaveLength(EXTRA);

		const second = await backend.mutation(
			internal.purge.purgeUnverified,
			{}
		);
		expect(second.count).toBe(EXTRA);
		expect(
			await backend.run(async (context) =>
				context.db.query("people").collect()
			)
		).toHaveLength(0);
	});

	it("purges an unverified prospect with no live token and keeps a former member whose staged token expired", async () => {
		const backend = convexTest(schema, modules);
		const [staleId, formerId] = await backend.run(async (context) => {
			const staleRow = await context.db.insert("people", {
				email: "s@example.com",
				firstName: "S",
				lastName: "",
				tier: "prospect",
				stage: "unverified",
				stageSince: 0,
			});
			const formerRow = await context.db.insert("people", {
				email: "f@example.com",
				firstName: "F",
				lastName: "",
				tier: "former",
				stage: "active",
				stageSince: 0,
				verifiedAt: 1,
			});
			await issueToken(context, {
				token: "old",
				purpose: "application",
				personId: formerRow,
				ttlMs: -1,
				payload: {
					firstName: "X",
					lastName: "",
					phone: "",
					vertical: ["ai"],
					venture: {},
					submittedAt: 0,
				},
			});
			await context.db.insert("personEvents", {
				personId: formerRow,
				at: 0,
				kind: "transition",
				event: "SUBMIT",
				to: "prospect.unverified",
			});
			return [staleRow, formerRow];
		});
		const result = await backend.mutation(
			internal.purge.purgeUnverified,
			{}
		);
		expect(result.count).toBe(1);
		expect(result.tokens).toBe(1);
		expect(
			await backend.run((context) => context.db.get(staleId))
		).toBeNull();
		expect(
			await backend.run((context) => context.db.get(formerId))
		).not.toBeNull();
		expect(
			await backend.run((context) =>
				context.db.query("personEvents").collect()
			)
		).toHaveLength(1);
		expect(
			await backend.run((context) =>
				context.db.query("confirmTokens").collect()
			)
		).toHaveLength(0);
	});

	it("purges an abandoned unconfirmed visitor, but keeps a confirmed one", async () => {
		// The public visitor form is the other self-serve, bot-reachable
		// surface (see Global Constraints), so it gets the same sweep as
		// prospect — but only ever the abandoned ones, never a confirmed
		// visitor. Both fixtures live in one test so the confirmed row's
		// survival is proven against the very run that deletes its sibling,
		// not just against a run with nothing else in the table.
		const backend = convexTest(schema, modules);
		const staleId = await backend.run(async (context) =>
			context.db.insert("people", {
				email: "stale-visitor@example.com",
				firstName: "Stale",
				lastName: "Visitor",
				tier: "visitor",
				stage: "unverified",
				stageSince: Date.now(),
			})
		);
		const confirmedId = await backend.run(async (context) =>
			context.db.insert("people", {
				email: "confirmed-visitor@example.com",
				firstName: "Confirmed",
				lastName: "Visitor",
				tier: "visitor",
				stage: "verified",
				stageSince: Date.now(),
				verifiedAt: Date.now(),
			})
		);

		const purged = await backend.mutation(
			internal.purge.purgeUnverified,
			{}
		);
		expect(purged.count).toBe(1);
		expect(
			await backend.run(async (context) => context.db.get(staleId))
		).toBeNull();
		expect(
			await backend.run(async (context) => context.db.get(confirmedId))
		).not.toBeNull();
	});
});

describe("purgeEmail", () => {
	it("deletes the person, their signatures, events and confirm tokens, and leaves others", async () => {
		const backend = setup();
		await backend.run(async (context) => {
			const personId = await context.db.insert("people", {
				email: "gone@example.com",
				firstName: "Gone",
				lastName: "Person",
				tier: "member",
				stage: "active",
				stageSince: Date.now(),
			});
			await context.db.insert("people", {
				email: "stay@example.com",
				firstName: "Stay",
				lastName: "Person",
				tier: "member",
				stage: "active",
				stageSince: Date.now(),
			});
			await context.db.insert("signatures", {
				personId,
				email: "gone@example.com",
				variant: "member",
				signedName: "Gone Person",
				agreementVersion: "v1",
				agreementHash: "h",
				signedAt: Date.now(),
			});
			await context.db.insert("personEvents", {
				personId,
				at: Date.now(),
				kind: "transition",
				event: "IMPORT",
				to: "member.active",
			});
			await issueToken(context, {
				token: "staged",
				purpose: "application",
				personId,
				ttlMs: DAY,
			});
		});

		const result = await backend.mutation(internal.purge.purgeEmail, {
			email: "gone@example.com",
		});
		expect(result.deleted).toBe(4);
		const left = await backend.run(async (context) =>
			context.db.query("people").collect()
		);
		expect(left.map((person) => person.email)).toEqual([
			"stay@example.com",
		]);
		const tokens = await backend.run((context) =>
			context.db.query("confirmTokens").collect()
		);
		expect(tokens).toHaveLength(0);
	});

	it("deletes the person's personState row and leaves others", async () => {
		const backend = setup();
		await backend.run(async (context) => {
			const goneId = await context.db.insert("people", {
				email: "gone@example.com",
				firstName: "Gone",
				lastName: "Person",
				tier: "member",
				stage: "active",
				stageSince: Date.now(),
			});
			const stayId = await context.db.insert("people", {
				email: "stay@example.com",
				firstName: "Stay",
				lastName: "Person",
				tier: "member",
				stage: "active",
				stageSince: Date.now(),
			});
			await context.db.insert("personState", {
				personId: goneId,
				lastPath: "/tasks",
			});
			await context.db.insert("personState", {
				personId: stayId,
				lastPath: "/community",
			});
		});

		await backend.mutation(internal.purge.purgeEmail, {
			email: "gone@example.com",
		});

		const rows = await backend.run((context) =>
			context.db.query("personState").collect()
		);
		expect(rows.map((row) => row.lastPath)).toEqual(["/community"]);
	});

	it("deletes the person's notification history and leaves other people's", async () => {
		const backend = setup();
		const createdAt = Date.now();
		const stayId = await backend.run(async (context) => {
			const goneId = await context.db.insert("people", {
				email: "gone@example.com",
				firstName: "Gone",
				lastName: "Person",
				tier: "member",
				stage: "active",
				stageSince: createdAt,
			});
			const stay = await context.db.insert("people", {
				email: "stay@example.com",
				firstName: "Stay",
				lastName: "Person",
				tier: "member",
				stage: "active",
				stageSince: createdAt,
			});
			for (const personId of [goneId, stay]) {
				await context.db.insert("notifications", {
					personId,
					kind: "taskAssigned",
					title: "New task assigned",
					body: "Wire it",
					url: "/tasks",
					createdAt,
				});
			}
			return stay;
		});

		const result = await backend.mutation(internal.purge.purgeEmail, {
			email: "gone@example.com",
		});

		expect(result.deleted).toBe(2);
		const left = await backend.run((context) =>
			context.db.query("notifications").collect()
		);
		expect(left.map((row) => row.personId)).toEqual([stayId]);
	});
});

const GONE = {
	email: "zeb.quixley@example.com",
	firstName: "Zebulon",
	lastName: "Quixley",
};

/** A person named in every way the schema allows, beside a person who stays. */
async function seedEverywhere(backend: ReturnType<typeof setup>) {
	const at = Date.now();
	const name = `${GONE.firstName} ${GONE.lastName}`;
	const seeded = await backend.run(async (context) => {
		const goneId = await context.db.insert("people", {
			...GONE,
			tier: "board",
			stage: "active",
			stageSince: at,
		});
		const stayId = await context.db.insert("people", {
			email: "stay@example.com",
			firstName: "Stay",
			lastName: "Person",
			tier: "guest",
			stage: "active",
			stageSince: at,
			hostedById: goneId,
			door: { override: "force_on", byId: goneId, at },
			onboarding: {
				steps: {},
				boardSteps: { whatsapp: { completedAt: at, byId: goneId } },
			},
			board: { noteLog: [{ authorId: goneId, text: "fine", at }] },
		});
		// An imported guest whose host only resolved to a display name.
		await context.db.insert("people", {
			email: "legacy@example.com",
			firstName: "Legacy",
			lastName: "Guest",
			tier: "guest",
			stage: "active",
			stageSince: at,
			hostedBy: name,
		});
		const fileId = await context.storage.store(
			new Blob(["%PDF agreement"])
		);
		const signatureId = await context.db.insert("signatures", {
			personId: goneId,
			email: GONE.email,
			variant: "member",
			signedName: name,
			agreementVersion: "v1",
			agreementHash: "h",
			signedAt: at,
			fileId,
		});
		const projectId = await context.db.insert("projects", {
			name: "Roof",
			leaderId: goneId,
			createdBy: goneId,
		});
		const taskId = await context.db.insert("tasks", {
			title: "Fix it",
			status: "backlog",
			assigneeIds: [goneId, stayId],
			projectId,
			createdBy: goneId,
		});
		const eventId = await context.db.insert("events", {
			name: "Demo night",
			startsAt: at,
			endsAt: at + DAY,
			startsAtLocal: "2026-10-08T18:00:00+02:00[Europe/Zurich]",
			endsAtLocal: "2026-10-09T18:00:00+02:00[Europe/Zurich]",
			createdBy: goneId,
			createdAt: at,
		});
		await context.db.insert("eventAttendance", {
			personId: goneId,
			eventId,
			confirmedAt: at,
		});
		await context.db.insert("personEvents", {
			personId: goneId,
			at,
			kind: "field_edit",
			field: "email",
			before: "old@example.com",
			after: GONE.email,
		});
		await context.db.insert("personEvents", {
			personId: stayId,
			at,
			actorId: goneId,
			kind: "field_edit",
			field: "hostedById",
			after: goneId,
			meta: { reviewers: [goneId] },
		});
		const doorRow = {
			operation: "unlock" as const,
			trigger: "app" as const,
			lockNames: ["Downstairs"],
			outcome: "ok" as const,
		};
		await context.db.insert("doorLog", {
			...doorRow,
			at,
			personId: goneId,
			actorId: goneId,
			email: GONE.email,
			name,
		});
		// Written before `personId` was stored: only the address finds it.
		await context.db.insert("doorLog", {
			...doorRow,
			at,
			email: GONE.email,
			name,
		});
		await context.db.insert("doorLog", {
			...doorRow,
			operation: "revoke",
			trigger: "override",
			at,
			personId: stayId,
			actorId: goneId,
			email: "stay@example.com",
			name: "Stay Person",
		});
		await issueToken(context, {
			token: "gone-own",
			purpose: "application",
			personId: goneId,
			ttlMs: DAY,
		});
		await context.db.insert("pushSubscriptions", {
			personId: goneId,
			endpoint: "https://push.example/gone",
			p256dh: "k",
			auth: "a",
			userAgent: "UA",
			createdAt: at,
		});
		for (const personId of [goneId, stayId])
			await context.db.insert("notifications", {
				personId,
				kind: "taskAssigned",
				title: "New task",
				body: "Fix it",
				url: "/tasks",
				createdAt: at,
			});
		// Their own request, a perk they are the contact for and created, and
		// someone else's request whose status they last moved.
		const perkId = await context.db.insert("perks", {
			partner: "Example Cloud",
			title: "Cloud credits",
			terms: "Credits for the first year.",
			category: "cloud",
			contactId: goneId,
			createdBy: goneId,
			createdAt: at,
		});
		await context.db.insert("perkRequests", {
			perkId,
			personId: goneId,
			requestedAt: at,
			note: `${name} here, keen on this one.`,
			status: "requested",
			statusAt: at,
		});
		await context.db.insert("perkRequests", {
			perkId,
			personId: stayId,
			requestedAt: at,
			status: "granted",
			statusAt: at,
			statusById: goneId,
		});
		return { goneId, stayId, fileId, signatureId, taskId, projectId };
	});
	const user = (await backend.mutation(components.betterAuth.adapter.create, {
		input: {
			model: "user",
			data: {
				email: GONE.email,
				name,
				emailVerified: true,
				createdAt: at,
				updatedAt: at,
			},
		},
	})) as { _id: string };
	await backend.mutation(components.betterAuth.adapter.create, {
		input: {
			model: "session",
			data: {
				token: "session-secret",
				userId: user._id,
				expiresAt: at + DAY,
				createdAt: at,
				updatedAt: at,
				userAgent: "UA",
			},
		},
	});
	await backend.mutation(components.betterAuth.adapter.create, {
		input: {
			model: "account",
			data: {
				accountId: user._id,
				providerId: "magic-link",
				userId: user._id,
				createdAt: at,
				updatedAt: at,
			},
		},
	});
	await backend.mutation(components.betterAuth.adapter.create, {
		input: {
			model: "verification",
			data: {
				identifier: "hashed-link",
				value: JSON.stringify({ email: GONE.email }),
				expiresAt: at + DAY,
				createdAt: at,
				updatedAt: at,
			},
		},
	});
	return seeded;
}

describe("purgeEmail erases the person everywhere", () => {
	it("leaves no row naming them, no stored file, and no sign-in records", async () => {
		const backend = setup();
		const { goneId, stayId, fileId, taskId, projectId } =
			await seedEverywhere(backend);

		await backend.mutation(internal.purge.purgeEmail, {
			email: GONE.email,
		});

		const traces = [GONE.email, GONE.firstName, GONE.lastName, goneId];
		const leaks = await backend.run(async (context) => {
			const found: string[] = [];
			for (const table of Object.keys(schema.tables)) {
				const rows = await context.db
					.query(table as "people")
					.collect();
				found.push(
					...rows.flatMap((row) => {
						const json = JSON.stringify(row);
						return traces
							.filter((trace) => json.includes(trace))
							.map((trace) => `${table}: ${trace}`);
					})
				);
			}
			return found;
		});
		expect(leaks).toEqual([]);
		expect(
			await backend.run((context) => context.storage.get(fileId))
		).toBeNull();

		// References on what stays are stripped; the rows themselves are kept.
		const kept = await backend.run(async (context) => ({
			stay: await context.db.get(stayId),
			task: await context.db.get(taskId),
			project: await context.db.get(projectId),
			doorLog: await context.db.query("doorLog").collect(),
		}));
		expect(kept.task?.assigneeIds).toEqual([stayId]);
		expect(kept.project?.name).toBe("Roof");
		expect(kept.stay?.board?.noteLog?.[0].text).toBe("fine");
		expect(kept.doorLog.map((row) => row.email)).toEqual([
			"stay@example.com",
		]);

		const after = await backend.query(internal.people.exportPerson, {
			email: GONE.email,
		});
		expect(after.people).toEqual([]);
		expect(after.auth).toEqual([]);
		for (const model of ["session", "account", "verification"] as const) {
			const rows = (await backend.query(
				components.betterAuth.adapter.findMany,
				{
					model,
					paginationOpts: { cursor: null, numItems: 10 },
				}
			)) as { page: unknown[] };
			expect(rows.page, model).toEqual([]);
		}
	});
});

describe("purgeEmail erases the linked login", () => {
	it("erases the login the person is linked to even when its email drifted, and keeps others", async () => {
		const backend = setup();
		const drifted = await seedLogin(backend, "drifted@example.com");
		const other = await seedLogin(backend, "other@example.com");
		await backend.run((context) =>
			context.db.insert("people", {
				email: "gone@example.com",
				firstName: "G",
				lastName: "Gone",
				tier: "member",
				stage: "active",
				stageSince: 1,
				authUserId: drifted,
			})
		);
		const result = await backend.mutation(internal.purge.purgeEmail, {
			email: "gone@example.com",
		});
		expect(result.auth).toBeGreaterThan(0);
		expect(await loginEmail(backend, drifted)).toBeNull();
		expect(await loginEmail(backend, other)).toBe("other@example.com");
	});
});

describe("exportPerson", () => {
	it("returns what is held about the person, without sign-in secrets or other people's rows", async () => {
		const backend = setup();
		const { goneId, stayId, signatureId, taskId, projectId } =
			await seedEverywhere(backend);

		const out = await backend.query(internal.people.exportPerson, {
			email: GONE.email,
		});

		expect(out.people).toHaveLength(1);
		const [{ person, records, references, agreementPdfs }] = out.people;
		expect(person._id).toBe(goneId);
		expect(agreementPdfs.map((pdf) => pdf.signatureId)).toEqual([
			signatureId,
		]);
		expect(agreementPdfs[0].url).toMatch(/^https?:\/\//);
		// Only their own records come back whole: one of each, plus their
		// own door row (the legacy one is listed below, by address).
		expect(
			// oxlint-disable-next-line eslint/id-length -- conventional comparator parameter names
			Object.keys(records).toSorted((a, b) => a.localeCompare(b))
		).toEqual([
			"confirmTokens",
			"doorLog",
			"eventAttendance",
			"notifications",
			"perkRequests",
			"personEvents",
			"pushSubscriptions",
			"signatures",
		]);
		for (const rows of Object.values(records)) expect(rows).toHaveLength(1);
		// Everything else that names them is only pointed at.
		expect(references).toEqual(
			expect.arrayContaining([
				{ table: "people", id: stayId, field: "hostedById" },
				{ table: "people", id: stayId, field: "door.byId" },
				{
					table: "people",
					id: stayId,
					field: "board.noteLog.0.authorId",
				},
				{ table: "tasks", id: taskId, field: "assigneeIds.0" },
				{ table: "tasks", id: taskId, field: "createdBy" },
				{ table: "projects", id: projectId, field: "leaderId" },
			])
		);
		// Nothing of the people they are linked to is disclosed.
		const json = JSON.stringify(out);
		for (const other of [
			"stay@example.com",
			"Stay Person",
			"legacy@example.com",
			"Roof",
			"Demo night",
		])
			expect(json).not.toContain(other);
		// Their earlier address is included; the legacy door row under the
		// current one comes back, the person who stays's row does not.
		expect(
			// oxlint-disable-next-line eslint/id-length -- conventional comparator parameter names
			out.addresses.toSorted((a, b) => a.localeCompare(b))
		).toEqual(["old@example.com", GONE.email]);
		expect(out.legacyDoorLog).toHaveLength(1);
		expect(out.legacyDoorLog[0].personId).toBeUndefined();
		const current = out.auth.find((auth) => auth.address === GONE.email);
		expect(current?.user?.email).toBe(GONE.email);
		expect(current?.sessions).toHaveLength(1);
		expect(JSON.stringify(out.auth)).not.toContain("session-secret");
	});
});

describe("purgeEmail never reaches another person's records", () => {
	it("keeps the door history of whoever holds an address the person used, and door rows naming someone else", async () => {
		const backend = setup();
		const { stayId } = await seedEverywhere(backend);
		const doorRow = {
			operation: "unlock" as const,
			trigger: "app" as const,
			lockNames: ["Downstairs"],
			outcome: "ok" as const,
			at: Date.now(),
		};
		const kept = await backend.run(async (context) => {
			// Someone else took over the address the person changed away from.
			const takerId = await context.db.insert("people", {
				email: "old@example.com",
				firstName: "Taker",
				lastName: "Over",
				tier: "member",
				stage: "active",
				stageSince: Date.now(),
			});
			return [
				await context.db.insert("doorLog", {
					...doorRow,
					personId: takerId,
					email: "old@example.com",
					name: "Taker Over",
				}),
				// No personId, under an address someone else holds now.
				await context.db.insert("doorLog", {
					...doorRow,
					email: "old@example.com",
					name: "Taker Over",
				}),
				// Someone else's row stored under the person's current address.
				await context.db.insert("doorLog", {
					...doorRow,
					personId: stayId,
					email: GONE.email,
					name: "Stay Person",
				}),
			];
		});

		await backend.mutation(internal.purge.purgeEmail, {
			email: GONE.email,
		});

		const left = await backend.run(async (context) =>
			Promise.all(kept.map((id) => context.db.get(id)))
		);
		expect(left.map((row) => row?._id)).toEqual(kept);
	});

	it("keeps a legacy host name when the guest's host id is someone else's", async () => {
		const backend = setup();
		const { stayId } = await seedEverywhere(backend);
		const guestId = await backend.run((context) =>
			context.db.insert("people", {
				email: "other-guest@example.com",
				firstName: "Other",
				lastName: "Guest",
				tier: "guest",
				stage: "active",
				stageSince: Date.now(),
				hostedById: stayId,
				hostedBy: `${GONE.firstName} ${GONE.lastName}`,
			})
		);

		await backend.mutation(internal.purge.purgeEmail, {
			email: GONE.email,
		});

		const guest = await backend.run((context) => context.db.get(guestId));
		expect(guest?.hostedBy).toBe(`${GONE.firstName} ${GONE.lastName}`);
	});

	it("leaves a live magic link for an address that merely contains theirs", async () => {
		const backend = setup();
		await seedEverywhere(backend);
		const at = Date.now();
		const other = `x${GONE.email}`;
		await backend.mutation(components.betterAuth.adapter.create, {
			input: {
				model: "verification",
				data: {
					identifier: "other-link",
					value: JSON.stringify({ email: other }),
					expiresAt: at + DAY,
					createdAt: at,
					updatedAt: at,
				},
			},
		});

		await backend.mutation(internal.purge.purgeEmail, {
			email: GONE.email,
		});

		const { page } = (await backend.query(
			components.betterAuth.adapter.findMany,
			{
				model: "verification",
				paginationOpts: { cursor: null, numItems: 10 },
			}
		)) as { page: { identifier: string }[] };
		expect(page.map((row) => row.identifier)).toEqual(["other-link"]);
	});
});

describe("purgeEmail erases every address the person used", () => {
	it("removes the sign-in records and legacy door rows under an address they changed away from", async () => {
		const backend = setup();
		await seedEverywhere(backend);
		const at = Date.now();
		// `seedEverywhere` records an email change from old@example.com.
		const oldUser = (await backend.mutation(
			components.betterAuth.adapter.create,
			{
				input: {
					model: "user",
					data: {
						email: "old@example.com",
						name: "Zebulon Quixley",
						emailVerified: true,
						createdAt: at,
						updatedAt: at,
					},
				},
			}
		)) as { _id: string };
		await backend.mutation(components.betterAuth.adapter.create, {
			input: {
				model: "session",
				data: {
					token: "old-session",
					userId: oldUser._id,
					expiresAt: at + DAY,
					createdAt: at,
					updatedAt: at,
				},
			},
		});
		const legacyId = await backend.run((context) =>
			context.db.insert("doorLog", {
				operation: "unlock",
				trigger: "app",
				lockNames: ["Downstairs"],
				outcome: "ok",
				at,
				email: "old@example.com",
				name: "Zebulon Quixley",
			})
		);

		const result = await backend.mutation(internal.purge.purgeEmail, {
			email: GONE.email,
		});

		expect(
			// oxlint-disable-next-line eslint/id-length -- conventional comparator parameter names
			result.addresses.toSorted((a, b) => a.localeCompare(b))
		).toEqual(["old@example.com", GONE.email]);
		expect(
			await backend.run((context) => context.db.get(legacyId))
		).toBeNull();
		for (const model of ["user", "session"] as const) {
			const { page } = (await backend.query(
				components.betterAuth.adapter.findMany,
				{ model, paginationOpts: { cursor: null, numItems: 10 } }
			)) as { page: unknown[] };
			expect(page, model).toEqual([]);
		}
	});
});

describe("purgeEmail and perks", () => {
	it("deletes the requester's perk requests and keeps the perk and other people's", async () => {
		const backend = setup();
		const at = Date.now();
		const ids = await backend.run(async (context) => {
			const goneId = await context.db.insert("people", {
				email: "gone@example.com",
				firstName: "Gone",
				lastName: "Person",
				tier: "member",
				stage: "active",
				stageSince: at,
			});
			const stayId = await context.db.insert("people", {
				email: "stay@example.com",
				firstName: "Stay",
				lastName: "Board",
				tier: "board",
				stage: "active",
				stageSince: at,
			});
			const perkId = await context.db.insert("perks", {
				partner: "Example Cloud",
				title: "Cloud credits",
				terms: "Credits for the first year.",
				category: "cloud",
				contactId: stayId,
				createdBy: stayId,
				createdAt: at,
			});
			for (const personId of [goneId, stayId])
				await context.db.insert("perkRequests", {
					perkId,
					personId,
					requestedAt: at,
					note: "Keen on this one.",
					status: "requested",
					statusAt: at,
				});
			return { stayId, perkId };
		});

		const result = await backend.mutation(internal.purge.purgeEmail, {
			email: "gone@example.com",
		});

		// The person and their one request.
		expect(result.deleted).toBe(2);
		const left = await backend.run(async (context) => ({
			perk: await context.db.get(ids.perkId),
			requests: await context.db.query("perkRequests").collect(),
		}));
		expect(left.perk?.contactId).toBe(ids.stayId);
		expect(left.requests.map((request) => request.personId)).toEqual([
			ids.stayId,
		]);
	});

	it("strips an erased contact, creator and status changer, and keeps the perk and the request", async () => {
		const backend = setup();
		const at = Date.now();
		const ids = await backend.run(async (context) => {
			const goneId = await context.db.insert("people", {
				email: "gone@example.com",
				firstName: "Gone",
				lastName: "Board",
				tier: "board",
				stage: "active",
				stageSince: at,
			});
			const stayId = await context.db.insert("people", {
				email: "stay@example.com",
				firstName: "Stay",
				lastName: "Person",
				tier: "member",
				stage: "active",
				stageSince: at,
			});
			const perkId = await context.db.insert("perks", {
				partner: "Example Cloud",
				title: "Cloud credits",
				terms: "Credits for the first year.",
				category: "cloud",
				validUntil: "2026-12-31",
				contactId: goneId,
				createdBy: goneId,
				createdAt: at,
			});
			const requestId = await context.db.insert("perkRequests", {
				perkId,
				personId: stayId,
				requestedAt: at,
				status: "granted",
				statusAt: at,
				statusById: goneId,
			});
			return { stayId, perkId, requestId };
		});

		const result = await backend.mutation(internal.purge.purgeEmail, {
			email: "gone@example.com",
		});

		// The perk and the request each lose the person's id.
		expect(result.stripped).toBe(2);
		const kept = await backend.run(async (context) => ({
			perk: await context.db.get(ids.perkId),
			request: await context.db.get(ids.requestId),
		}));
		expect(kept.perk).toMatchObject({
			partner: "Example Cloud",
			title: "Cloud credits",
			validUntil: "2026-12-31",
		});
		expect(kept.perk?.contactId).toBeUndefined();
		expect(kept.perk?.createdBy).toBeUndefined();
		expect(kept.request).toMatchObject({
			personId: ids.stayId,
			status: "granted",
		});
		expect(kept.request?.statusById).toBeUndefined();
	});

	it("deletes the requester's CLI approvals and keeps the other person's", async () => {
		const backend = setup();
		const at = Date.now();
		const stayId = await backend.run(async (context) => {
			const goneId = await context.db.insert("people", {
				email: "gone@example.com",
				firstName: "Gone",
				lastName: "Person",
				tier: "member",
				stage: "active",
				stageSince: at,
			});
			const stayId = await context.db.insert("people", {
				email: "stay@example.com",
				firstName: "Stay",
				lastName: "Board",
				tier: "board",
				stage: "active",
				stageSince: at,
			});
			for (const requesterPersonId of [goneId, stayId])
				await context.db.insert("cliApprovals", {
					requesterPersonId,
					sessionId: "session-1",
					items: [],
					state: "pending",
					createdAt: at,
					expiresAt: at + 60_000,
				});
			return stayId;
		});

		const result = await backend.mutation(internal.purge.purgeEmail, {
			email: "gone@example.com",
		});

		// The person and their one approval.
		expect(result.deleted).toBe(2);
		const approvals = await backend.run((context) =>
			context.db.query("cliApprovals").collect()
		);
		expect(approvals.map((row) => row.requesterPersonId)).toEqual([stayId]);
	});

	it("deletes the CLI logins the person approved and keeps the ones another board member approved", async () => {
		const backend = setup();
		const at = Date.now();
		const stayId = await backend.run(async (context) => {
			const goneId = await context.db.insert("people", {
				email: "gone@example.com",
				firstName: "Gone",
				lastName: "Person",
				tier: "board",
				stage: "active",
				stageSince: at,
			});
			const stayId = await context.db.insert("people", {
				email: "stay@example.com",
				firstName: "Stay",
				lastName: "Board",
				tier: "board",
				stage: "active",
				stageSince: at,
			});
			for (const approvedBy of [goneId, stayId])
				await context.db.insert("cliLogins", {
					codeHash: `code-${approvedBy}`,
					pollSecretHash: `poll-${approvedBy}`,
					hostname: "laptop",
					createdAt: at,
					expiresAt: at + 60_000,
					approvedBy,
				});
			return stayId;
		});

		await backend.mutation(internal.purge.purgeEmail, {
			email: "gone@example.com",
		});

		const logins = await backend.run((context) =>
			context.db.query("cliLogins").collect()
		);
		expect(logins.map((row) => row.approvedBy)).toEqual([stayId]);
	});
});

describe("purge and the activity log", () => {
	it("erasure deletes the activity rows about the person and keeps, with actor unknown, the rows they made", async () => {
		const backend = setup();
		const { stayId } = await seedEverywhere(backend);
		const at = Date.now();
		const ids = await backend.run(async (context) => {
			const gone = await context.db
				.query("people")
				.withIndex("by_email", (range) => range.eq("email", GONE.email))
				.unique();
			const goneId = gone?._id;
			if (goneId === undefined) throw new Error("GONE not seeded");
			return {
				goneId,
				about: await context.db.insert("activityLog", {
					at,
					kind: "person.transition",
					module: "people",
					page: "community",
					actor: "person",
					actorId: goneId,
					personId: goneId,
					details: { type: "transition", event: "promote" },
				}),
				madeByGone: await context.db.insert("activityLog", {
					at,
					kind: "person.transition",
					module: "people",
					page: "community",
					actor: "person",
					actorId: goneId,
					personId: stayId,
					details: { type: "transition", event: "promote" },
				}),
			};
		});

		await backend.mutation(internal.purge.purgeEmail, {
			email: GONE.email,
		});

		const [about, madeBy] = await backend.run(async (context) =>
			Promise.all([
				context.db.get(ids.about),
				context.db.get(ids.madeByGone),
			])
		);
		expect(about).toBeNull();
		expect(madeBy?.personId).toBe(stayId);
		expect(madeBy?.actorId).toBeUndefined();
		expect(madeBy?.actor).toBe("unknown");
	});

	it("erasure deletes a CLI row about the person and anonymises a CLI row they made, dropping its hostname and session id", async () => {
		const backend = setup();
		const { stayId } = await seedEverywhere(backend);
		const at = Date.now();
		const ids = await backend.run(async (context) => {
			const gone = await context.db
				.query("people")
				.withIndex("by_email", (range) => range.eq("email", GONE.email))
				.unique();
			const goneId = gone?._id;
			if (goneId === undefined) throw new Error("GONE not seeded");
			const cli = {
				at,
				module: "cli" as const,
				page: "system" as const,
				actor: "person" as const,
				via: "cli" as const,
				sessionId: "session-gone",
				cliHostname: "laptop.example.com",
				details: { type: "none" as const },
			};
			return {
				approvedAboutGone: await context.db.insert("activityLog", {
					...cli,
					kind: "cli.login_approved",
					actorId: goneId,
					personId: goneId,
					label: "laptop.example.com",
				}),
				madeByGone: await context.db.insert("activityLog", {
					...cli,
					kind: "cli.command_approved",
					actorId: goneId,
					personId: stayId,
					label: "tasks.remove",
				}),
			};
		});

		await backend.mutation(internal.purge.purgeEmail, {
			email: GONE.email,
		});

		const [about, madeBy] = await backend.run(async (context) =>
			Promise.all([
				context.db.get(ids.approvedAboutGone),
				context.db.get(ids.madeByGone),
			])
		);
		expect(about).toBeNull();
		expect(madeBy?.actor).toBe("unknown");
		expect(madeBy?.actorId).toBeUndefined();
		expect(madeBy?.personId).toBe(stayId);
		expect(madeBy?.cliHostname).toBeUndefined();
		expect(madeBy?.sessionId).toBeUndefined();
		expect(madeBy?.via).toBe("cli");
	});

	it("erasure finds the address a field edit changed away from, and the door activity rows under it", async () => {
		const backend = setup();
		const { stayId } = await seedEverywhere(backend);
		const at = Date.now();
		const { ownEdit, legacyDoor, stayDoor } = await backend.run(
			async (context) => {
				const gone = await context.db
					.query("people")
					.withIndex("by_email", (range) =>
						range.eq("email", GONE.email)
					)
					.unique();
				const goneId = gone?._id;
				if (goneId === undefined) throw new Error("GONE not seeded");
				const edit = {
					at,
					kind: "person.field_edit" as const,
					module: "people" as const,
					page: "community" as const,
					actor: "person" as const,
					actorId: goneId,
					personId: goneId,
					details: {
						type: "fieldEdit" as const,
						field: "email",
						before: "activity-old@example.com",
						after: GONE.email,
					},
				};
				return {
					ownEdit: await context.db.insert("activityLog", edit),
					legacyDoor: await context.db.insert("activityLog", {
						at,
						kind: "door.unlock",
						module: "door",
						page: "space",
						actor: "person",
						email: "activity-old@example.com",
						details: {
							type: "door",
							trigger: "app",
							lockNames: ["Downstairs"],
						},
					}),
					stayDoor: await context.db.insert("activityLog", {
						at,
						kind: "door.unlock",
						module: "door",
						page: "space",
						actor: "person",
						personId: stayId,
						email: GONE.email,
						details: {
							type: "door",
							trigger: "app",
							lockNames: ["Downstairs"],
						},
					}),
				};
			}
		);

		const result = await backend.mutation(internal.purge.purgeEmail, {
			email: GONE.email,
		});

		expect(result.addresses).toContain("activity-old@example.com");
		const [edit, door, kept] = await backend.run(async (context) =>
			Promise.all([
				context.db.get(ownEdit),
				context.db.get(legacyDoor),
				context.db.get(stayDoor),
			])
		);
		expect(edit).toBeNull();
		expect(door).toBeNull();
		expect(kept?._id).toBe(stayDoor);
	});

	it("the abandoned purge deletes a prospect's activity rows and events with them", async () => {
		const backend = convexTest(schema, modules);
		const { goneId, activity } = await backend.run(async (context) => {
			const personId = await context.db.insert("people", {
				email: "abandoned-log@example.com",
				firstName: "Stale",
				lastName: "Log",
				tier: "prospect",
				stage: "unverified",
				stageSince: Date.now() - 30 * DAY,
			});
			await context.db.insert("personEvents", {
				personId,
				at: Date.now(),
				kind: "field_edit",
				field: "firstName",
			});
			const rowId = await context.db.insert("activityLog", {
				at: Date.now(),
				kind: "application.submitted",
				module: "people",
				page: "community",
				actor: "unknown",
				personId,
				details: { type: "none" },
			});
			return { goneId: personId, activity: rowId };
		});

		const { count } = await backend.mutation(
			internal.purge.purgeUnverified,
			{}
		);

		expect(count).toBe(1);
		expect(
			await backend.run(async (context) => [
				await context.db.get(goneId),
				await context.db.get(activity),
			])
		).toEqual([null, null]);
	});

	it("the abandoned purge keeps a prospect whose activity rows exceed one batch until they drain", async () => {
		const backend = convexTest(schema, modules);
		const goneId = await backend.run(async (context) => {
			const personId = await context.db.insert("people", {
				email: "chatty-prospect@example.com",
				firstName: "Chatty",
				lastName: "Prospect",
				tier: "prospect",
				stage: "unverified",
				stageSince: Date.now() - 30 * DAY,
			});
			for (let index = 0; index < BATCH_SIZE + 1; index++) {
				await context.db.insert("activityLog", {
					at: Date.now(),
					kind: "application.submitted",
					module: "people",
					page: "community",
					actor: "unknown",
					personId,
					details: { type: "none" },
				});
			}
			return personId;
		});

		const first = await backend.mutation(
			internal.purge.purgeUnverified,
			{}
		);
		expect(first.count).toBe(0);
		expect(
			await backend.run(async (context) => context.db.get(goneId))
		).not.toBeNull();
		expect(
			await backend.run(async (context) =>
				context.db
					.query("activityLog")
					.withIndex("by_personId_and_at", (range) =>
						range.eq("personId", goneId)
					)
					.collect()
			)
		).toHaveLength(1);

		const second = await backend.mutation(
			internal.purge.purgeUnverified,
			{}
		);
		expect(second.count).toBe(1);
		expect(
			await backend.run(async (context) => context.db.get(goneId))
		).toBeNull();
	});
});

describe("the abandoned purge and the rows a prospect acted on", () => {
	it("keeps the rows the prospect made, with the actor unknown and no actor id", async () => {
		const backend = convexTest(schema, modules);
		const { goneId, made } = await backend.run(async (context) => {
			const personId = await context.db.insert("people", {
				email: "acted-prospect@example.com",
				firstName: "Acted",
				lastName: "Prospect",
				tier: "prospect",
				stage: "unverified",
				stageSince: Date.now() - 30 * DAY,
			});
			const rowId = await context.db.insert("activityLog", {
				at: Date.now(),
				kind: "application.submitted",
				module: "people",
				page: "community",
				actor: "person",
				actorId: personId,
				details: { type: "none" },
			});
			return { goneId: personId, made: rowId };
		});

		const { count } = await backend.mutation(
			internal.purge.purgeUnverified,
			{}
		);

		expect(count).toBe(1);
		const [gone, kept] = await backend.run(async (context) => [
			await context.db.get(goneId),
			await context.db.get(made),
		]);
		expect(gone).toBeNull();
		expect(kept).toMatchObject({ actor: "unknown" });
		expect(kept?.actorId).toBeUndefined();
	});

	it("stops charging writes once the run's budget is spent, and leaves the prospects after it", async () => {
		const backend = convexTest(schema, modules);
		const prospects = await backend.run(async (context) => {
			const ids = [];
			for (let index = 0; index < 6; index++) {
				const personId = await context.db.insert("people", {
					email: `budget-${String(index)}@example.com`,
					firstName: "Budget",
					lastName: "Prospect",
					tier: "prospect",
					stage: "unverified",
					stageSince: Date.now() - 30 * DAY,
				});
				for (let row = 0; row < BATCH_SIZE; row++)
					await context.db.insert("activityLog", {
						at: Date.now(),
						kind: "application.submitted",
						module: "people",
						page: "community",
						actor: "unknown",
						personId,
						details: { type: "none" },
					});
				ids.push(personId);
			}
			return ids;
		});
		expect(PURGE_WRITE_BUDGET / BATCH_SIZE).toBe(5);

		const { count } = await backend.mutation(
			internal.purge.purgeUnverified,
			{}
		);

		expect(count).toBe(0);
		const last = prospects.at(-1);
		const untouched = await backend.run(async (context) =>
			context.db
				.query("activityLog")
				.withIndex("by_personId_and_at", (range) =>
					range.eq("personId", last as NonNullable<typeof last>)
				)
				.collect()
		);
		expect(untouched).toHaveLength(BATCH_SIZE);
	});

	it("never starts a phase its budget cannot cover, so a run writes no more than the budget", async () => {
		const backend = convexTest(schema, modules);
		const prospects = await backend.run(async (context) => {
			const ids = [];
			for (let index = 0; index < 5; index++) {
				const personId = await context.db.insert("people", {
					email: `phase-budget-${String(index)}@example.com`,
					firstName: "Phase",
					lastName: "Budget",
					tier: "prospect",
					stage: "unverified",
					stageSince: Date.now() - 30 * DAY,
				});
				for (let row = 0; row < 100; row++) {
					await context.db.insert("activityLog", {
						at: Date.now(),
						kind: "application.submitted",
						module: "people",
						page: "community",
						actor: "unknown",
						personId,
						details: { type: "none" },
					});
					await context.db.insert("personEvents", {
						personId,
						at: Date.now(),
						kind: "field_edit",
						field: "firstName",
					});
				}
				ids.push(personId);
			}
			return ids;
		});

		const { count } = await backend.mutation(
			internal.purge.purgeUnverified,
			{}
		);

		// Three prospects take 201 writes each (603 of 1000). The fourth has its
		// rows deleted, but the budget falls under a batch before its own row, so
		// it waits for the next run, and the fifth never starts. The old check
		// (budget above zero) let the fifth start and write past the budget.
		expect(count).toBe(3);
		const last = prospects.at(-1);
		expect(
			await backend.run((context) =>
				context.db.get(last as NonNullable<typeof last>)
			)
		).not.toBeNull();
	});
});

describe("purgeUnverified and the activity log", () => {
	it("logs the count of prospects it purges", async () => {
		const backend = convexTest(schema, modules);
		await backend.run(async (context) => {
			const personId = await context.db.insert("people", {
				email: "stale@example.com",
				firstName: "Stale",
				lastName: "Prospect",
				tier: "prospect",
				stage: "unverified",
				stageSince: Date.now(),
			});
			await issueToken(context, {
				token: "stale-log",
				purpose: "application",
				personId,
				ttlMs: -DAY,
			});
		});
		await backend.mutation(internal.purge.purgeUnverified, {});
		const rows = await backend.run((context) =>
			context.db
				.query("activityLog")
				.withIndex("by_kind_and_at", (range) =>
					range.eq("kind", "system.prospects_purged")
				)
				.collect()
		);
		expect(rows.map((row) => activityRowShape(row))).toEqual([
			{
				kind: "system.prospects_purged",
				actor: "system",
				actorId: undefined,
				personId: undefined,
				entity: undefined,
				related: undefined,
				label: undefined,
				details: { type: "count", count: 1 },
			},
		]);
		expect(rows[0]?.actor).toBe("system");
	});

	it("logs nothing when it purges no prospect", async () => {
		const backend = convexTest(schema, modules);
		await backend.mutation(internal.purge.purgeUnverified, {});
		const rows = await backend.run((context) =>
			context.db
				.query("activityLog")
				.withIndex("by_kind_and_at", (range) =>
					range.eq("kind", "system.prospects_purged")
				)
				.collect()
		);
		expect(rows).toEqual([]);
	});
});

describe("purgeEmail and the TV pairing approver", () => {
	it("strips approvedBy from a pairing the person approved and leaves a valid pairing row", async () => {
		const backend = setup();
		const { goneId, stayId, pairingId, pollSecretHash } = await backend.run(
			async (context) => {
				const gone = await context.db.insert("people", {
					email: GONE.email,
					firstName: GONE.firstName,
					lastName: GONE.lastName,
					tier: "board",
					stage: "active",
					stageSince: Date.now(),
				});
				const stay = await context.db.insert("people", {
					email: "stay.board@example.com",
					firstName: "Stay",
					lastName: "Board",
					tier: "board",
					stage: "active",
					stageSince: Date.now(),
				});
				const pairing = await context.db.insert("tvPairings", {
					codeHash: "code-erase",
					pollSecretHash: "poll-erase",
					expiresAt: Date.now() + DAY,
					approved: true,
					approvedBy: gone,
				});
				await context.db.insert("tvPairings", {
					codeHash: "code-keep",
					pollSecretHash: "poll-keep",
					expiresAt: Date.now() + DAY,
					approved: true,
					approvedBy: stay,
				});
				return {
					goneId: gone,
					stayId: stay,
					pairingId: pairing,
					pollSecretHash: "poll-erase",
				};
			}
		);

		await backend.mutation(internal.purge.purgeEmail, {
			email: GONE.email,
		});

		const after = await backend.run((context) => context.db.get(pairingId));
		expect(after).not.toBeNull();
		expect(after?.approved).toBe(true);
		expect(Object.keys(after ?? {})).not.toContain("approvedBy");
		const kept = await backend.run((context) =>
			context.db
				.query("tvPairings")
				.withIndex("by_approvedBy", (range) =>
					range.eq("approvedBy", stayId)
				)
				.collect()
		);
		expect(kept).toHaveLength(1);
		expect(
			await backend.run((context) =>
				context.db
					.query("tvPairings")
					.withIndex("by_approvedBy", (range) =>
						range.eq("approvedBy", goneId)
					)
					.collect()
			)
		).toEqual([]);
		expect(
			await backend.mutation(internal.tvInternal.claimPairing, {
				pollSecretHash,
				tokenHash: "t-erase",
				now: Date.now(),
			})
		).toBe("claimed");
	});
});

describe("erasure and chat suggestions", () => {
	it("deletes the ones that quote or name the person, and keeps the rest", async () => {
		const backend = setup();
		const { stayId } = await seedEverywhere(backend);
		await backend.run(async (context) => {
			const gone = await context.db
				.query("people")
				.withIndex("by_email", (range) => range.eq("email", GONE.email))
				.unique();
			if (gone === null) throw new Error("GONE not seeded");
			const goneId = gone._id;
			function congrats(
				key: string,
				senderId: Id<"people">,
				founderId: Id<"people">
			) {
				return {
					sourceKey: key,
					kind: "congrats" as const,
					status: "approved" as const,
					payload: {
						kind: "congrats" as const,
						congrats: {
							founderName: "Someone",
							founderId,
							quote: "We raised",
							milestoneType: "funding",
						},
					},
					citedMessages: [
						{
							messageId: key,
							sentAt: 1,
							senderName: "Someone",
							senderId,
							text: "We raised",
						},
					],
					confidence: 0.9,
					firstSeenAt: 1,
					decidedBy: goneId,
				};
			}
			for (const row of [
				congrats("said", goneId, stayId),
				congrats("named", stayId, goneId),
				congrats("other", stayId, stayId),
			])
				await context.db.insert("chatSuggestions", row);
		});

		await backend.mutation(internal.purge.purgeEmail, {
			email: GONE.email,
		});

		const left = await backend.run((context) =>
			context.db.query("chatSuggestions").collect()
		);
		const kept = left.filter(({ sourceKey }) =>
			["said", "named", "other"].includes(sourceKey)
		);
		expect(kept.map(({ sourceKey }) => sourceKey)).toEqual(["other"]);
		expect(kept[0]).not.toHaveProperty("decidedBy");
	});
});

describe("erasure scrubs the erased person's name from search text", () => {
	it("rebuilds the text of a row they made, without their name or email, and keeps the other person's", async () => {
		const backend = setup();
		const { stayId } = await seedEverywhere(backend);
		const made = await backend.run(async (context) => {
			const gone = await context.db
				.query("people")
				.withIndex("by_email", (range) => range.eq("email", GONE.email))
				.unique();
			if (gone === null) throw new Error("GONE not seeded");
			return logActivity(context, {
				kind: "person.note_added",
				actorId: gone._id,
				personId: stayId,
				details: { type: "none" },
			});
		});
		const before = await backend.run((context) => context.db.get(made));
		expect(before?.searchText).toContain("zebulon");

		await backend.mutation(internal.purge.purgeEmail, {
			email: GONE.email,
		});

		const after = await backend.run((context) => context.db.get(made));
		expect(after?.actor).toBe("unknown");
		expect(after?.searchText).toBe(
			"added note stay person dded ded ed ote te tay ay erson rson son on"
		);
	});

	it("rebuilds the text of a row an abandoned prospect made, without their name", async () => {
		const backend = convexTest(schema, modules);
		const { goneId, made } = await backend.run(async (context) => {
			const personId = await context.db.insert("people", {
				email: "acted-prospect@example.com",
				firstName: "Acted",
				lastName: "Prospect",
				tier: "prospect",
				stage: "unverified",
				stageSince: Date.now() - 30 * DAY,
			});
			const rowId = await context.db.insert("activityLog", {
				at: Date.now(),
				kind: "application.submitted",
				module: "people",
				page: "community",
				actor: "person",
				actorId: personId,
				details: { type: "none" },
				searchText: "submitted application acted prospect",
			});
			return { goneId: personId, made: rowId };
		});

		await backend.mutation(internal.purge.purgeUnverified, {});

		const [gone, kept] = await backend.run(async (context) => [
			await context.db.get(goneId),
			await context.db.get(made),
		]);
		expect(gone).toBeNull();
		expect(kept?.searchText).toBe(
			"submitted application ubmitted bmitted mitted itted tted ted ed pplication plication lication ication cation ation tion ion on"
		);
	});
});

/** The suggestion ids of the chat slides in config.xml. */
async function chatSlideIds(backend: ReturnType<typeof setup>) {
	const row = await backend.run((context) =>
		context.db.query("tvConfig").first()
	);
	const parsed = parseConfigXml(row?.xml ?? "");
	return parsed.isOk()
		? parsed.value.slides.flatMap((slide) =>
				slide.source === "chat" && slide.suggestion !== undefined
					? [slide.suggestion]
					: []
			)
		: [];
}

describe("erasure takes a chat opinion's slide off the TV", () => {
	it("removes the slide and its files when the erased person is quoted", async () => {
		const backend = setup();
		await seedEverywhere(backend);
		const id = await backend.run(async (context) => {
			const gone = await context.db
				.query("people")
				.withIndex("by_email", (range) => range.eq("email", GONE.email))
				.unique();
			if (gone === null) throw new Error("GONE not seeded");
			return context.db.insert("chatSuggestions", {
				sourceKey: "opinion:quoted",
				kind: "opinion",
				status: "approved",
				payload: {
					kind: "opinion",
					opinion: { title: "Tabs beat spaces" },
				},
				citedMessages: [
					{
						messageId: "quoted",
						sentAt: 1,
						senderName: "Someone",
						senderId: gone._id,
						speaker: 0,
						text: "Tabs are better. Spaces are fine too.",
					},
					{
						messageId: "other",
						sentAt: 2,
						senderName: "Someone else",
						speaker: 1,
						text: "Spaces win.",
					},
				],
				confidence: 0.7,
				firstSeenAt: 1,
				decidedAt: Date.now(),
				tvUntil: Date.now() + 86_400_000,
			});
		});
		await backend.action(internal.tvChat.renderChatSlide, {
			suggestionId: id,
		});
		expect(await chatSlideIds(backend)).toEqual([id]);

		await backend.mutation(internal.purge.purgeEmail, {
			email: GONE.email,
		});

		expect(await chatSlideIds(backend)).toEqual([]);
		const files = await backend.run((context) =>
			context.db
				.query("tvAssets")
				.withIndex("by_sourceSuggestion", (range) =>
					range.eq("sourceSuggestionId", id)
				)
				.collect()
		);
		expect(files).toEqual([]);
	});
});
