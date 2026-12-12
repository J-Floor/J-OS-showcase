import { convexTest, type TestConvex } from "convex-test";
import { describe, expect, it } from "vitest";

import { runAndCollectLogs } from "../../test-stubs/runAndCollectLogs.ts";
import { scheduledJobs } from "../../test-stubs/scheduledJobs.ts";
import { internal } from "../_generated/api";
import { MIGRATION_PAGE_SIZE } from "../lib/migrationPaging.ts";
import schema from "../schema.ts";

const modules = import.meta.glob("/convex/**/*.*s");
const OVER_ONE_PAGE = MIGRATION_PAGE_SIZE + 1;

type Tester = TestConvex<typeof schema>;

async function seedOnboarded(backend: Tester) {
	return backend.run(async (context) => {
		const base = {
			firstName: "Tour",
			lastName: "Person",
			tier: "member" as const,
			stage: "active" as const,
			stageSince: 0,
		};
		return {
			seen: await context.db.insert("people", {
				...base,
				email: "seen@example.com",
				onboarding: {
					steps: { rules: { completedAt: 1 } },
					tourSeen: true,
				},
			}),
			unseen: await context.db.insert("people", {
				...base,
				email: "unseen@example.com",
				onboarding: { steps: {}, tourSeen: false },
			}),
			plain: await context.db.insert("people", {
				...base,
				email: "plain@example.com",
				onboarding: { steps: {} },
			}),
			board: await context.db.insert("people", {
				...base,
				email: "board@example.com",
				tier: "board",
			}),
		};
	});
}

describe("clearTourSeen", () => {
	it("unsets the flag on every onboarding record and leaves the rest", async () => {
		const backend = convexTest(schema, modules);
		const ids = await seedOnboarded(backend);

		const result = await backend.mutation(
			internal.legacy.restoreTourSeen.clearTourSeen,
			{}
		);

		expect(result.set).toBe(2);
		const [seen, unseen, plain, board] = await backend.run(
			async (context) => [
				await context.db.get(ids.seen),
				await context.db.get(ids.unseen),
				await context.db.get(ids.plain),
				await context.db.get(ids.board),
			]
		);
		expect(seen?.onboarding).toStrictEqual({
			steps: { rules: { completedAt: 1 } },
		});
		expect(unseen?.onboarding).toStrictEqual({ steps: {} });
		expect(plain?.onboarding).toStrictEqual({ steps: {} });
		expect(board?.onboarding).toBeUndefined();
	});

	it("only reports on a dry run", async () => {
		const backend = convexTest(schema, modules);
		const ids = await seedOnboarded(backend);

		const result = await backend.mutation(
			internal.legacy.restoreTourSeen.clearTourSeen,
			{ dryRun: true }
		);

		expect(result).toMatchObject({ set: 2, dryRun: true });
		const seen = await backend.run((context) => context.db.get(ids.seen));
		expect(seen?.onboarding?.tourSeen).toBe(true);
	});

	it("schedules itself with the next cursor while pages remain, and a dry run schedules nothing", async () => {
		const backend = convexTest(schema, modules);
		await backend.run(async (context) => {
			for (let index = 0; index < OVER_ONE_PAGE; index++)
				await context.db.insert("people", {
					firstName: "Tour",
					lastName: "Person",
					email: `tour${String(index)}@example.com`,
					tier: "member",
					stage: "active",
					stageSince: 0,
					onboarding: { steps: {}, tourSeen: true },
				});
		});

		await backend.mutation(internal.legacy.restoreTourSeen.clearTourSeen, {
			dryRun: true,
		});
		expect(await scheduledJobs(backend)).toEqual([]);

		await runAndCollectLogs(backend, async () => {
			const first = await backend.mutation(
				internal.legacy.restoreTourSeen.clearTourSeen,
				{}
			);
			const jobs = await scheduledJobs(backend);
			expect(jobs).toHaveLength(1);
			expect(jobs[0]?.name).toBe("legacy/restoreTourSeen:clearTourSeen");
			expect(jobs[0]?.args).toEqual([{ cursor: first.continueCursor }]);
		});
	});
});
