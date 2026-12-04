import { parseAbsolute } from "@internationalized/date";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { withAuthComponents } from "../test-stubs/authComponents.ts";
import { runAndCollectLogs } from "../test-stubs/runAndCollectLogs.ts";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { perkPath, perkRequestPath } from "./emails/urls.ts";
import { SITE_TIMEZONE } from "./lib/time.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

const BOARD_EMAIL = "board@example.com";
const HOUR = 3_600_000;

async function seedBoard(backend: ReturnType<typeof convexTest>) {
	const boardId = await backend.run((context) =>
		context.db.insert("people", {
			email: BOARD_EMAIL,
			firstName: "Board",
			lastName: "Person",
			tier: "board",
			stage: "active",
			stageSince: Date.now(),
		})
	);
	return {
		boardId,
		asBoard: backend.withIdentity({ email: BOARD_EMAIL }),
	};
}

function localFromEpoch(ms: number): string {
	return parseAbsolute(new Date(ms).toISOString(), SITE_TIMEZONE).toString();
}

async function jobsNamed(backend: ReturnType<typeof convexTest>, name: string) {
	const jobs = await backend.run((context) =>
		context.db.system.query("_scheduled_functions").collect()
	);
	return jobs.filter((job) => job.name === name);
}

describe("event delete cascade", () => {
	it("cancels the reminders, drops the picture and schedules the attendance purge", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard, boardId } = await seedBoard(backend);
		const now = Date.now();
		// Jobs scheduled by an earlier transaction, as createEvent leaves them.
		const eventId = await asBoard.mutation(api.events.createEvent, {
			name: "Demo Night",
			startsAtLocal: localFromEpoch(now + 2 * HOUR),
			endsAtLocal: localFromEpoch(now + 4 * HOUR),
		});
		const { pictureId, reminders } = await backend.run(async (context) => {
			const pictureId = await context.storage.store(
				new Blob(["picture"])
			);
			const startingSoon = await context.scheduler.runAfter(
				HOUR,
				internal.notify.eventReminders.startingSoon,
				{ eventId, startsAt: now + 2 * HOUR }
			);
			const endingSoon = await context.scheduler.runAfter(
				HOUR,
				internal.notify.eventReminders.endingSoon,
				{ eventId, endsAt: now + 4 * HOUR }
			);
			await context.db.patch(eventId, {
				pictureId,
				reminderJobIds: { startingSoon, endingSoon },
			});
			await context.db.insert("eventAttendance", {
				personId: boardId,
				eventId,
				confirmedAt: now,
			});
			return { pictureId, reminders: [startingSoon, endingSoon] };
		});

		await asBoard.mutation(api.events.deleteEvent, { eventId });

		for (const reminder of reminders) {
			const job = await backend.run((context) =>
				context.db.system.get(reminder)
			);
			expect(job?.state.kind).toBe("canceled");
		}
		expect(
			await backend.run((context) =>
				context.db.system.get("_storage", pictureId)
			)
		).toBeNull();
		const purges = await jobsNamed(backend, "events:purgeEventAttendance");
		expect(purges).toHaveLength(1);
		expect(purges[0].args).toEqual([{ eventId }]);
	});
});

describe("perk delete cascade", () => {
	it("schedules the request and notification purges", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard } = await seedBoard(backend);
		const perkId = await backend.run((context) =>
			context.db.insert("perks", {
				partner: "Example Cloud",
				title: "Credits",
				terms: "Terms apply.",
				category: "other",
				createdAt: Date.now(),
			})
		);

		await asBoard.mutation(api.perks.deletePerk, { perkId });

		const requests = await jobsNamed(backend, "perks:purgePerkRequests");
		expect(requests).toHaveLength(1);
		expect(requests[0].args).toEqual([{ perkId }]);
		const notifications = await jobsNamed(
			backend,
			"perks:purgePerkNotifications"
		);
		expect(notifications).toHaveLength(1);
		expect(notifications[0].args).toEqual([{ perkId }]);
	});
});

describe("perk request delete cascade", () => {
	it("schedules the notification purge, which deletes the rows at the request's path", async () => {
		const backend = convexTest(schema, modules);
		const { boardId } = await seedBoard(backend);
		const { perkId, requestId, otherRequestId } = await backend.run(
			async (context) => {
				const perkId = await context.db.insert("perks", {
					partner: "Example Cloud",
					title: "Credits",
					terms: "Terms apply.",
					category: "other",
					createdAt: Date.now(),
				});
				async function insertRequest(requestedAt: number) {
					return context.db.insert("perkRequests", {
						perkId,
						personId: boardId,
						requestedAt,
						status: "requested",
						statusAt: requestedAt,
					});
				}
				const requestId = await insertRequest(1);
				const otherRequestId = await insertRequest(2);
				return { perkId, requestId, otherRequestId };
			}
		);
		async function insertNotification(url: string) {
			return backend.run((context) =>
				context.db.insert("notifications", {
					personId: boardId,
					kind: "perkRequested",
					title: "Perk requested",
					body: "Example Cloud · Credits",
					url,
					createdAt: Date.now(),
				})
			);
		}
		await insertNotification(perkRequestPath(requestId));
		await insertNotification(perkRequestPath(otherRequestId));
		// Not a request's: only `purgePerkNotifications` owns this one.
		await insertNotification(perkPath(perkId));

		// The purge job deletes through the trigger-wrapped builders.
		await runAndCollectLogs(backend, () =>
			backend.mutation(internal.perks.purgePerkRequests, { perkId })
		);

		const jobs = await jobsNamed(
			backend,
			"perks:purgeRequestNotifications"
		);
		const scheduledIds = jobs.map(
			(job) =>
				(job.args[0] as { requestId: Id<"perkRequests"> }).requestId
		);
		expect(new Set(scheduledIds)).toEqual(
			new Set([requestId, otherRequestId])
		);
		expect(scheduledIds).toHaveLength(2);

		const left = await backend.run((context) =>
			context.db.query("notifications").collect()
		);
		expect(left.map((row) => row.url)).toEqual([perkPath(perkId)]);
	});
});

describe("person erasure cascade", () => {
	it("queues the notification purge for a request the erased person made", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const { requestId } = await backend.run(async (context) => {
			const personId = await context.db.insert("people", {
				email: "gone@example.com",
				firstName: "Gone",
				lastName: "Member",
				tier: "member",
				stage: "active",
				stageSince: Date.now(),
			});
			const perkId = await context.db.insert("perks", {
				partner: "Example Cloud",
				title: "Credits",
				terms: "Terms apply.",
				category: "other",
				createdAt: Date.now(),
			});
			const requestId = await context.db.insert("perkRequests", {
				perkId,
				personId,
				requestedAt: 1,
				status: "requested",
				statusAt: 1,
			});
			return { requestId };
		});

		await runAndCollectLogs(backend, () =>
			backend.mutation(internal.purge.purgeEmail, {
				email: "gone@example.com",
			})
		);

		const jobs = await jobsNamed(
			backend,
			"perks:purgeRequestNotifications"
		);
		expect(jobs).toHaveLength(1);
		expect(jobs[0].args).toEqual([{ requestId }]);
	});
});
