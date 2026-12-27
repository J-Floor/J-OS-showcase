import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { activityRows } from "../test-stubs/activityRows.ts";
import { withAuthComponents } from "../test-stubs/authComponents.ts";
import { seedLogin } from "../test-stubs/logins.ts";
import { runAndCollectLogs } from "../test-stubs/runAndCollectLogs.ts";
import { scheduledJobs } from "../test-stubs/scheduledJobs.ts";

import { internal } from "./_generated/api";
import { logActivity } from "./lib/activity/log.ts";
import { normalizeEmail } from "./lib/emailAddress.ts";
import { MIGRATION_PAGE_SIZE } from "./lib/migrationPaging.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

function createTester() {
	return convexTest(schema, modules);
}
type Tester = ReturnType<typeof createTester>;

// Raw inserts on purpose: they bypass every writer's normalization, which is
// exactly how the rows this migration exists for were written.
async function seedPerson(backend: Tester, email: string) {
	return backend.run((context) =>
		context.db.insert("people", {
			email,
			firstName: "Case",
			lastName: "Person",
			tier: "member",
			stage: "active",
			stageSince: 1,
		})
	);
}

describe("migrateEmailCase", () => {
	it("lowercases non-canonical emails, leaves canonical rows alone, and is a no-op on re-run", async () => {
		const backend = createTester();
		const mixed = await seedPerson(backend, "Ada@Example.COM");
		const padded = await seedPerson(backend, "  grace@example.com ");
		const canonical = await seedPerson(backend, "alan@example.com");
		const before = await backend.run((context) =>
			context.db.get(canonical)
		);

		expect(
			await backend.query(internal.migrations.previewEmailCase, {})
		).toMatchObject({
			nonCanonical: [
				{ _id: mixed, email: "Ada@Example.COM" },
				{ _id: padded, email: "  grace@example.com " },
			],
			isDone: true,
		});
		expect(
			await backend.mutation(internal.migrations.migrateEmailCase, {})
		).toEqual({ peoplePatched: 2, collisions: 0, isDone: true });

		const mixedRow = await backend.run((context) => context.db.get(mixed));
		expect(mixedRow?.email).toBe("ada@example.com");
		const paddedRow = await backend.run((context) =>
			context.db.get(padded)
		);
		expect(paddedRow?.email).toBe("grace@example.com");
		expect(
			await backend.run((context) => context.db.get(canonical))
		).toEqual(before);

		expect(
			await backend.mutation(internal.migrations.migrateEmailCase, {})
		).toEqual({ peoplePatched: 0, collisions: 0, isDone: true });
		expect(
			await backend.query(internal.migrations.previewEmailCase, {})
		).toMatchObject({ nonCanonical: [], isDone: true });
	});

	it("skips and counts a row whose canonical email another person holds", async () => {
		const backend = createTester();
		const holder = await seedPerson(backend, "ada@example.com");
		const clash = await seedPerson(backend, "Ada@example.com");
		const loner = await seedPerson(backend, "Grace@example.com");
		const clashBefore = await backend.run((context) =>
			context.db.get(clash)
		);

		expect(
			await backend.query(internal.migrations.findEmailCollisions, {})
		).toEqual([
			{
				email: "ada@example.com",
				people: [
					{ _id: holder, email: "ada@example.com" },
					{ _id: clash, email: "Ada@example.com" },
				],
			},
		]);
		expect(
			await backend.mutation(internal.migrations.migrateEmailCase, {})
		).toEqual({ peoplePatched: 1, collisions: 1, isDone: true });

		expect(await backend.run((context) => context.db.get(clash))).toEqual(
			clashBefore
		);
		const lonerRow = await backend.run((context) => context.db.get(loner));
		expect(lonerRow?.email).toBe("grace@example.com");
		const ada = await backend.run((context) =>
			context.db
				.query("people")
				.withIndex("by_email", (range) =>
					range.eq("email", "ada@example.com")
				)
				.collect()
		);
		expect(ada.map((person) => person._id)).toEqual([holder]);
		expect(
			await backend.query(internal.migrations.previewEmailCase, {})
		).toMatchObject({ nonCanonical: [{ _id: clash }] });
	});

	it("counts the second of two variants that only collide with each other", async () => {
		const backend = createTester();
		const first = await seedPerson(backend, "Ada@example.com");
		const second = await seedPerson(backend, "ADA@example.com");

		expect(
			await backend.mutation(internal.migrations.migrateEmailCase, {})
		).toEqual({ peoplePatched: 1, collisions: 1, isDone: true });
		const firstRow = await backend.run((context) => context.db.get(first));
		expect(firstRow?.email).toBe("ada@example.com");
		const secondRow = await backend.run((context) =>
			context.db.get(second)
		);
		expect(secondRow?.email).toBe("ADA@example.com");
	});

	it("walks every page by scheduling itself", async () => {
		const backend = createTester();
		const total = 250;
		await backend.run(async (context) => {
			for (let index = 0; index < total; index++) {
				await context.db.insert("people", {
					email: `Paged${String(index)}@Example.com`,
					firstName: "Paged",
					lastName: "Person",
					tier: "visitor",
					stage: "verified",
					stageSince: 1,
				});
			}
		});

		let first: unknown;
		await runAndCollectLogs(backend, async () => {
			first = await backend.mutation(
				internal.migrations.migrateEmailCase,
				{}
			);
		});
		expect(first).toEqual({
			peoplePatched: 100,
			collisions: 0,
			isDone: false,
		});

		const people = await backend.run((context) =>
			context.db.query("people").collect()
		);
		expect(people).toHaveLength(total);
		expect(
			people.filter(
				(person) => person.email !== normalizeEmail(person.email)
			)
		).toEqual([]);
	});
});

describe("repairGuestWithoutAgreement", () => {
	it("moves an active guest with no guest agreement to onboarding with the document step re-opened, audited", async () => {
		const backend = createTester();
		const id = await backend.run(async (context) => {
			const pid = await context.db.insert("people", {
				email: "m@example.com",
				firstName: "M",
				lastName: "A",
				tier: "guest",
				stage: "active",
				stageSince: 1,
				activatedAt: 1,
				// Every step ticked, the document one under the member agreement.
				onboarding: {
					steps: {
						welcome: { completedAt: 1 },
						document: { completedAt: 1 },
						rules: { completedAt: 1 },
						visit: { completedAt: 1 },
					},
					boardSteps: { whatsapp: { completedAt: 1 } },
				},
			});
			await context.db.insert("signatures", {
				personId: pid,
				email: "m@example.com",
				variant: "member",
				signedName: "M A",
				agreementVersion: "t",
				agreementHash: "",
				signedAt: 1,
			});
			return pid;
		});
		await backend.mutation(
			internal.migrations.repairGuestWithoutAgreement,
			{
				personId: id,
			}
		);
		await backend.run(async (context) => {
			const row = await context.db.get(id);
			expect(row?.stage).toBe("onboarding");
			// The wizard must have the agreement left to ask for.
			expect(
				// oxlint-disable-next-line eslint/id-length -- conventional comparator parameter names
				Object.keys(row?.onboarding?.steps ?? {}).sort((a, b) =>
					a.localeCompare(b)
				)
			).toEqual(["rules", "visit", "welcome"]);
			expect(row?.onboarding?.boardSteps).toEqual({
				whatsapp: { completedAt: 1 },
			});
			const events = await context.db.query("activityLog").collect();
			const event = events.find(
				(item) =>
					item.details.type === "transition" &&
					item.details.event === "REPAIR"
			);
			expect(event).toMatchObject({
				kind: "person.transition",
				actor: "system",
				details: {
					type: "transition",
					from: "guest.active",
					to: "guest.onboarding",
				},
			});
		});
	});

	it("refuses a guest who has the guest agreement", async () => {
		const backend = createTester();
		const id = await backend.run(async (context) => {
			const pid = await context.db.insert("people", {
				email: "ok@example.com",
				firstName: "O",
				lastName: "K",
				tier: "guest",
				stage: "active",
				stageSince: 1,
				activatedAt: 1,
			});
			await context.db.insert("signatures", {
				personId: pid,
				email: "ok@example.com",
				variant: "guest",
				signedName: "O K",
				agreementVersion: "t",
				agreementHash: "",
				signedAt: 1,
			});
			return pid;
		});
		await expect(
			backend.mutation(internal.migrations.repairGuestWithoutAgreement, {
				personId: id,
			})
		).rejects.toThrow();
	});
});

/** A live perk and request, a deleted perk and request, and one history
 *  row per case. */
async function seedOrphans(backend: Tester) {
	return backend.run(async (context) => {
		const personId = await context.db.insert("people", {
			email: "ada@example.com",
			firstName: "Ada",
			lastName: "Example",
			tier: "member",
			stage: "active",
			stageSince: 1,
		});
		const perk = {
			partner: "Example Cloud",
			title: "Cloud credits",
			terms: "Credits for the first year.",
			category: "cloud",
			createdAt: 1,
		} as const;
		const liveId = await context.db.insert("perks", perk);
		const goneId = await context.db.insert("perks", perk);
		const request = {
			personId,
			requestedAt: 1,
			status: "requested",
			statusAt: 1,
		} as const;
		const liveRequestId = await context.db.insert("perkRequests", {
			...request,
			perkId: liveId,
		});
		const goneRequestId = await context.db.insert("perkRequests", {
			...request,
			perkId: goneId,
		});
		await context.db.delete(goneRequestId);
		await context.db.delete(goneId);
		const rows: [string, string][] = [
			["perkAdded", `/perks?perk=${liveId}`],
			["perkAdded", `/perks?perk=${goneId}`],
			["perkExpiringSoon", `/perks?perk=${goneId}`],
			["perkRequestOutcome", `/perks?perk=${goneId}`],
			["perkRequested", `/perks?tab=requests&request=${liveRequestId}`],
			["perkRequested", `/perks?tab=requests&request=${goneRequestId}`],
			["taskAssigned", "/tasks?task=example"],
		];
		for (const [kind, url] of rows) {
			await context.db.insert("notifications", {
				personId,
				kind,
				title: "Title",
				body: "Body",
				url,
				createdAt: 1,
			});
		}
		return { liveId, liveRequestId };
	});
}

async function urls(backend: Tester): Promise<string[]> {
	const rows = await backend.run((context) =>
		context.db.query("notifications").collect()
	);
	return rows.map((row) => row.url);
}

describe("removeOrphanPerkNotifications", () => {
	it("deletes rows linking to a deleted perk or request, and keeps the rest", async () => {
		const backend = createTester();
		const { liveId, liveRequestId } = await seedOrphans(backend);

		const result = await backend.mutation(
			internal.migrations.removeOrphanPerkNotifications,
			{}
		);

		expect(result).toEqual(
			expect.objectContaining({ orphans: 4, isDone: true, dryRun: false })
		);
		expect(await urls(backend)).toEqual([
			`/perks?perk=${liveId}`,
			`/perks?tab=requests&request=${liveRequestId}`,
			"/tasks?task=example",
		]);
	});

	it("reports the orphans on a dry run, and deletes and schedules nothing", async () => {
		const backend = createTester();
		await seedOrphans(backend);

		const result = await backend.mutation(
			internal.migrations.removeOrphanPerkNotifications,
			{ dryRun: true }
		);

		expect(result).toEqual(
			expect.objectContaining({ orphans: 4, isDone: true, dryRun: true })
		);
		expect(await urls(backend)).toHaveLength(7);
		const jobs = await backend.run((context) =>
			context.db.system.query("_scheduled_functions").collect()
		);
		expect(jobs).toEqual([]);
	});
});

function setupWithAuth() {
	return withAuthComponents(createTester());
}

const OVER_ONE_PAGE = MIGRATION_PAGE_SIZE + 1;

describe("linkAuthUsers", () => {
	it("walks every page by scheduling itself, and a dry run schedules nothing", async () => {
		const backend = setupWithAuth();
		for (let index = 0; index < OVER_ONE_PAGE; index++) {
			const email = `login${String(index)}@example.com`;
			await seedPerson(backend, email);
			await seedLogin(backend, email);
		}

		const dry = await backend.mutation(internal.migrations.linkAuthUsers, {
			dryRun: true,
		});
		expect(dry).toMatchObject({ linked: 100, isDone: false });
		expect(await scheduledJobs(backend)).toEqual([]);

		await runAndCollectLogs(backend, async () => {
			const first = await backend.mutation(
				internal.migrations.linkAuthUsers,
				{}
			);
			const jobs = await scheduledJobs(backend);
			expect(jobs).toHaveLength(1);
			expect(jobs[0]?.name).toBe("migrations:linkAuthUsers");
			expect(jobs[0]?.args).toEqual([{ cursor: first.continueCursor }]);
		});

		const people = await backend.run((context) =>
			context.db.query("people").collect()
		);
		expect(people).toHaveLength(OVER_ONE_PAGE);
		expect(
			people.filter((person) => person.authUserId === undefined)
		).toEqual([]);
	});

	it("links every login to its person, reports the rest, and re-runs as a no-op", async () => {
		const backend = setupWithAuth();
		const personId = await seedPerson(backend, "ada@example.com");
		const user = await seedLogin(backend, "ada@example.com");
		await seedLogin(backend, "gone@example.com");
		async function linkedId() {
			const person = await backend.run((context) =>
				context.db.get(personId)
			);
			return person?.authUserId ?? null;
		}

		const dry = await backend.mutation(internal.migrations.linkAuthUsers, {
			dryRun: true,
		});
		expect(dry).toMatchObject({
			linked: 1,
			noPerson: 1,
			dryRun: true,
			isDone: true,
		});
		expect(await linkedId()).toBeNull();

		const real = await backend.mutation(
			internal.migrations.linkAuthUsers,
			{}
		);
		expect(real).toMatchObject({ linked: 1, noPerson: 1, isDone: true });
		expect(await linkedId()).toBe(user);

		const again = await backend.mutation(
			internal.migrations.linkAuthUsers,
			{
				dryRun: true,
			}
		);
		expect(again).toMatchObject({ linked: 0, unchanged: 1 });
	});
});

describe("rewriteOldJobRows", () => {
	it("turns each old count row into a job run, leaves other rows, and re-runs as a no-op", async () => {
		const backend = convexTest(schema, modules);
		const old = [
			{ kind: "system.retention", label: "Door log" },
			{ kind: "system.retention", label: "Wi-Fi opens" },
			{ kind: "system.retention", label: "System log" },
			{ kind: "system.suggestions_received" },
			{ kind: "system.suggestions_purged" },
			{ kind: "system.prospects_purged" },
		] as const;
		await backend.run(async (context) => {
			for (const row of [...old, { kind: "system.retention" } as const])
				await logActivity(context, {
					...row,
					system: true,
					details: { type: "count", count: 4 },
				});
			await logActivity(context, {
				kind: "system.job_run",
				system: true,
				details: { type: "job", job: "weather", outcome: "failed" },
			});
		});
		const before = await activityRows(backend);
		const migrate = internal.migrations.rewriteOldJobRows;
		expect(await backend.mutation(migrate, { dryRun: true })).toMatchObject(
			{ rewritten: 6, unknown: 1, isDone: true }
		);
		expect(await activityRows(backend)).toEqual(before);

		await backend.mutation(migrate, {});
		const rows = await activityRows(backend);
		expect(
			rows
				.slice(0, old.length)
				.map((row) => [row.kind, row.label, row.details])
		).toEqual(
			[
				"doorLog",
				"wifiOpens",
				"systemLog",
				"chatBot",
				"chatSuggestions",
				"applicants",
			].map((job) => [
				"system.job_run",
				undefined,
				{ type: "job", job, outcome: "done", count: 4 },
			])
		);
		expect(rows[0]?.searchText).toContain("cleanup");
		expect(rows.slice(old.length)).toEqual(before.slice(old.length));
		expect(await backend.mutation(migrate, { dryRun: true })).toMatchObject(
			{ rewritten: 0 }
		);
	});

	it("walks every page by itself", async () => {
		const backend = convexTest(schema, modules);
		await backend.run(async (context) => {
			for (let index = 0; index <= MIGRATION_PAGE_SIZE; index++)
				await logActivity(context, {
					kind: "system.prospects_purged",
					system: true,
					details: { type: "count", count: 1 },
				});
		});
		await runAndCollectLogs(backend, () =>
			backend.mutation(internal.migrations.rewriteOldJobRows, {})
		);
		const rows = await activityRows(backend);
		expect(new Set(rows.map((row) => row.kind))).toEqual(
			new Set(["system.job_run"])
		);
	});
});
