import { convexTest } from "convex-test";
import { describe, expect, it, vi } from "vitest";

import { activityShapes } from "../test-stubs/activityRows.ts";
import { runAndCollectLogs } from "../test-stubs/runAndCollectLogs.ts";
import { someoneIn } from "../test-stubs/someoneIn.ts";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { PURGE_BATCH } from "./lib/chat/constants.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

const NOW = Date.UTC(2026, 10, 28, 2, 0);
const cited = [
	{
		messageId: "msg-a",
		sentAt: NOW - 1000,
		senderName: "Ada Example",
		text: "Demo night Thursday 18:30 at J floor",
	},
];
const event = {
	kind: "event" as const,
	sourceKey: "event:msg-a",
	confidence: 0.9,
	citedMessages: cited,
	payload: {
		name: "Demo night",
		date: "2026-12-03",
		startTime: "18:30",
		endTime: "20:30",
		eventKind: "new" as const,
		dateAgreed: true,
		timeGuessed: false,
		atJfloorScore: 0.9,
	},
};

// The key of +41 79 000 00 00 under "test-secret": lib/chat/senderKey.test.ts.
const PHONE_DIGEST =
	"25bbf9c0a8609c6adeec49078546663b936a72101c8df78a29a41e3cdca822a0";

describe("upsertSuggestions", () => {
	it("names the person whose phone number the sender's key stands for", async () => {
		vi.stubEnv("CHAT_INGEST_SECRET", "test-secret");
		const backend = convexTest(schema, modules);
		const { id } = await someoneIn("member").signsInTo(backend);
		await backend.run(async (context) => {
			await context.db.patch(id, {
				firstName: "Grace",
				lastName: "Example",
				phone: "+41 79 000 00 00",
			});
		});
		const message = { ...cited[0], senderName: "gracie" };
		await backend.mutation(internal.chatIngest.upsertSuggestions, {
			suggestions: [
				{
					kind: "congrats",
					sourceKey: "congrats:msg-a",
					confidence: 0.9,
					citedMessages: [{ ...message, senderKey: PHONE_DIGEST }],
					payload: {
						founderName: "gracie",
						quote: "We raised",
						milestoneType: "funding",
					},
				},
				{
					...event,
					citedMessages: [{ ...message, senderKey: "0".repeat(64) }],
				},
			],
			now: NOW,
		});
		const [matched, unknown] = await backend.run((context) =>
			context.db.query("chatSuggestions").collect()
		);
		expect(matched.citedMessages).toEqual([
			{ ...message, senderName: "Grace Example", senderId: id },
		]);
		expect(matched.payload).toMatchObject({
			congrats: { founderName: "Grace Example", founderId: id },
		});
		expect(unknown.citedMessages).toEqual([message]);
		vi.unstubAllEnvs();
	});

	it("does not match an unconfirmed applicant, and keeps an earlier match", async () => {
		vi.stubEnv("CHAT_INGEST_SECRET", "test-secret");
		const backend = convexTest(schema, modules);
		const { id } = await someoneIn("member").signsInTo(backend);
		const phone = "+41 79 000 00 00";
		await backend.run(async (context) => {
			await context.db.patch(id, { phone });
			await context.db.insert("people", {
				email: "applicant@example.com",
				firstName: "False",
				lastName: "Name",
				phone,
				tier: "prospect",
				stage: "unverified",
				stageSince: NOW,
			});
		});
		const suggestions = [
			{
				...event,
				citedMessages: [{ ...cited[0], senderKey: PHONE_DIGEST }],
			},
		];
		async function senderId() {
			await backend.mutation(internal.chatIngest.upsertSuggestions, {
				suggestions,
				now: NOW,
			});
			const [row] = await backend.run((context) =>
				context.db.query("chatSuggestions").collect()
			);
			return row.citedMessages[0].senderId;
		}
		expect(await senderId()).toBe(id);
		await backend.run((context) => context.db.patch(id, { phone: "" }));
		expect(await senderId()).toBe(id);
		vi.unstubAllEnvs();
	});

	it("inserts a new suggestion as pending", async () => {
		const backend = convexTest(schema, modules);
		const result = await backend.mutation(
			internal.chatIngest.upsertSuggestions,
			{
				suggestions: [event],
				now: NOW,
			}
		);
		expect(result).toEqual({ inserted: 1, updated: 0 });
		const rows = await backend.run((context) =>
			context.db.query("chatSuggestions").collect()
		);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			status: "pending",
			kind: "event",
			firstSeenAt: NOW,
		});
		expect(rows[0]?.payload).toMatchObject({
			kind: "event",
			event: {
				startsAtLocal: "2026-12-03T18:30:00+01:00[Europe/Zurich]",
			},
		});
	});

	it("updates a pending suggestion with the same source key instead of duplicating", async () => {
		const backend = convexTest(schema, modules);
		await backend.mutation(internal.chatIngest.upsertSuggestions, {
			suggestions: [event],
			now: NOW,
		});
		const renamed = {
			...event,
			payload: { ...event.payload, name: "Demo night v2" },
		};
		const result = await backend.mutation(
			internal.chatIngest.upsertSuggestions,
			{
				suggestions: [renamed],
				now: NOW + 1,
			}
		);
		expect(result).toEqual({ inserted: 0, updated: 1 });
		const rows = await backend.run((context) =>
			context.db.query("chatSuggestions").collect()
		);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.payload).toMatchObject({
			event: { name: "Demo night v2" },
		});
		expect(rows[0]?.firstSeenAt).toBe(NOW);
	});

	it("never overwrites a decided suggestion", async () => {
		const backend = convexTest(schema, modules);
		await backend.mutation(internal.chatIngest.upsertSuggestions, {
			suggestions: [event],
			now: NOW,
		});
		await backend.run(async (context) => {
			const row = await context.db.query("chatSuggestions").first();
			if (row)
				await context.db.patch(row._id, {
					status: "rejected",
					decidedAt: NOW,
				});
		});
		const renamed = {
			...event,
			payload: { ...event.payload, name: "Demo night v2" },
		};
		const result = await backend.mutation(
			internal.chatIngest.upsertSuggestions,
			{
				suggestions: [renamed],
				now: NOW + 1,
			}
		);
		expect(result).toEqual({ inserted: 0, updated: 0 });
		const row = await backend.run((context) =>
			context.db.query("chatSuggestions").first()
		);
		expect(row?.payload).toMatchObject({ event: { name: "Demo night" } });
	});
});

async function pendingNew() {
	const backend = convexTest(schema, modules);
	await backend.mutation(internal.chatIngest.upsertSuggestions, {
		suggestions: [event],
		now: NOW,
	});
	return backend;
}

function repost(
	backend: ReturnType<typeof convexTest>,
	eventKind: "change" | "cancel"
) {
	return backend.mutation(internal.chatIngest.upsertSuggestions, {
		suggestions: [
			{
				...event,
				payload: { ...event.payload, name: "Moved", eventKind },
			},
		],
		now: NOW + 1,
	});
}

describe("a follow-up merged into a pending suggestion", () => {
	it("takes a change's fields but stays a new event, which still needs approving", async () => {
		const backend = await pendingNew();
		expect(await repost(backend, "change")).toEqual({
			inserted: 0,
			updated: 1,
		});
		const row = await backend.run((context) =>
			context.db.query("chatSuggestions").first()
		);
		expect(row?.payload).toMatchObject({
			event: { name: "Moved", eventKind: "new" },
		});
	});

	it("becomes a cancellation on a cancel", async () => {
		const backend = await pendingNew();
		await repost(backend, "cancel");
		const row = await backend.run((context) =>
			context.db.query("chatSuggestions").first()
		);
		expect(row?.payload).toMatchObject({
			event: { name: "Moved", eventKind: "cancel" },
		});
	});
});

describe("recordHeartbeat", () => {
	it("keeps exactly one status row", async () => {
		const backend = convexTest(schema, modules);
		const heartbeat = {
			connected: true,
			loggedOut: false,
			counts: { event: 1, congrats: 0, opinion: 2 },
			outcome: "done" as const,
		};
		await backend.mutation(internal.chatIngest.recordHeartbeat, {
			heartbeat,
			now: NOW,
		});
		await backend.mutation(internal.chatIngest.recordHeartbeat, {
			heartbeat,
			now: NOW + 1,
		});
		const rows = await backend.run((context) =>
			context.db.query("chatIngestStatus").collect()
		);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.receivedAt).toBe(NOW + 1);
	});
});

async function dispatchJobs(backend: ReturnType<typeof convexTest>) {
	const jobs = await backend.run((context) =>
		context.db.system.query("_scheduled_functions").collect()
	);
	return jobs.filter((job) => job.name === "notify/dispatch:run");
}

describe("digest notification", () => {
	it("schedules one chatSuggestionsReady dispatch when a batch inserts new suggestions", async () => {
		const backend = convexTest(schema, modules);
		await backend.mutation(internal.chatIngest.upsertSuggestions, {
			suggestions: [event],
			now: NOW,
		});
		const dispatches = await dispatchJobs(backend);
		expect(dispatches).toHaveLength(1);
		expect(dispatches[0]?.args[0]).toMatchObject({
			kind: "chatSuggestionsReady",
			payload: { event: 1, congrats: 0, opinion: 0 },
		});
	});

	it("counts each kind of the inserted suggestions", async () => {
		const backend = convexTest(schema, modules);
		const opinion = {
			kind: "opinion" as const,
			sourceKey: "opinion:msg-b",
			confidence: 0.8,
			citedMessages: cited,
			payload: { title: "Demo night was great" },
		};
		await backend.mutation(internal.chatIngest.upsertSuggestions, {
			suggestions: [event, opinion],
			now: NOW,
		});
		const dispatches = await dispatchJobs(backend);
		expect(dispatches).toHaveLength(1);
		expect(dispatches[0]?.args[0]).toMatchObject({
			payload: { event: 1, congrats: 0, opinion: 1 },
		});
	});

	it("schedules nothing more when the batch only updates", async () => {
		const backend = convexTest(schema, modules);
		await backend.mutation(internal.chatIngest.upsertSuggestions, {
			suggestions: [event],
			now: NOW,
		});
		const before = await dispatchJobs(backend);
		await backend.mutation(internal.chatIngest.upsertSuggestions, {
			suggestions: [event],
			now: NOW + 1,
		});
		expect(await dispatchJobs(backend)).toHaveLength(before.length);
	});
});

describe("heartbeatState", () => {
	const quiet = { event: 0, congrats: 0, opinion: 0 };

	it("is not offline before the bot has ever reported, so the alert starts after the first heartbeat", async () => {
		const backend = convexTest(schema, modules);
		expect(
			await backend.query(internal.chatIngest.heartbeatState, {
				now: NOW,
			})
		).toEqual({ problem: null, receivedAt: null });
	});

	it("is offline after 48 hours of silence and online before", async () => {
		const backend = convexTest(schema, modules);
		await backend.mutation(internal.chatIngest.recordHeartbeat, {
			heartbeat: {
				connected: true,
				loggedOut: false,
				counts: quiet,
				outcome: "done",
			},
			now: NOW,
		});
		expect(
			await backend.query(internal.chatIngest.heartbeatState, {
				now: NOW + 47 * 3_600_000,
			})
		).toMatchObject({ problem: null });
		expect(
			await backend.query(internal.chatIngest.heartbeatState, {
				now: NOW + 49 * 3_600_000,
			})
		).toMatchObject({ problem: "silent" });
	});

	it("is offline when the bot reports it was logged out", async () => {
		const backend = convexTest(schema, modules);
		await backend.mutation(internal.chatIngest.recordHeartbeat, {
			heartbeat: {
				connected: false,
				loggedOut: true,
				counts: quiet,
				outcome: "done",
			},
			now: NOW,
		});
		expect(
			await backend.query(internal.chatIngest.heartbeatState, {
				now: NOW + 1,
			})
		).toMatchObject({ problem: "logged-out" });
	});

	it("reports silence before the stale connection it last reported", async () => {
		const backend = convexTest(schema, modules);
		await backend.mutation(internal.chatIngest.recordHeartbeat, {
			heartbeat: {
				connected: false,
				loggedOut: false,
				counts: quiet,
				outcome: "done",
			},
			now: NOW,
		});
		expect(
			await backend.query(internal.chatIngest.heartbeatState, {
				now: NOW + 1,
			})
		).toMatchObject({ problem: "disconnected" });
		expect(
			await backend.query(internal.chatIngest.heartbeatState, {
				now: NOW + 49 * 3_600_000,
			})
		).toMatchObject({ problem: "silent" });
	});

	it("is quiet when the newest chat message is over 7 days old, and not when there is none yet", async () => {
		const backend = convexTest(schema, modules);
		const day = 86_400_000;
		function report(lastMessageAt?: number) {
			return backend.mutation(internal.chatIngest.recordHeartbeat, {
				heartbeat: {
					connected: true,
					loggedOut: false,
					counts: quiet,
					outcome: "done",
					...(lastMessageAt === undefined ? {} : { lastMessageAt }),
				},
				now: NOW,
			});
		}
		function state() {
			return backend.query(internal.chatIngest.heartbeatState, {
				now: NOW,
			});
		}
		await report(NOW - 6 * day);
		expect(await state()).toMatchObject({ problem: null });
		await report(NOW - 8 * day);
		expect(await state()).toMatchObject({ problem: "quiet" });
		await report();
		expect(await state()).toMatchObject({ problem: null });
	});
});

async function boardBackend() {
	const backend = convexTest(schema, modules);
	await backend.run((context) =>
		context.db.insert("people", {
			email: "b@example.org",
			firstName: "B",
			lastName: "O",
			tier: "board",
			stage: "active",
			stageSince: Date.now(),
		})
	);
	return backend;
}

const FINE_AGAIN = "Chat bot hears the chat again";

// With no email provider the board email is logged by subject. Without a title: the problems.
function alertEmails(logs: string[], title?: string) {
	const subjects = logs.filter((line) => line.includes("J floor: "));
	return title === undefined
		? subjects.filter((line) => !line.includes(FINE_AGAIN))
		: subjects.filter((line) => line.includes(`J floor: ${title}`));
}

const quietCounts = { event: 0, congrats: 0, opinion: 0 };

function reportHeartbeat(
	backend: ReturnType<typeof convexTest>,
	state: { connected: boolean; loggedOut: boolean }
) {
	return backend.mutation(internal.chatIngest.recordHeartbeat, {
		heartbeat: { ...state, counts: quietCounts, outcome: "done" },
		now: Date.now(),
	});
}

function runCheck(backend: ReturnType<typeof convexTest>) {
	return runAndCollectLogs(backend, () =>
		backend.action(internal.chatIngest.checkHeartbeat, {})
	);
}

describe("checkHeartbeat", () => {
	it("alerts once when silent, stays quiet, and announces the return", async () => {
		const backend = await boardBackend();
		expect(alertEmails(await runCheck(backend))).toHaveLength(0);
		await backend.mutation(internal.chatIngest.recordHeartbeat, {
			heartbeat: {
				connected: true,
				loggedOut: false,
				counts: quietCounts,
				outcome: "done",
			},
			now: Date.now() - 49 * 3_600_000,
		});
		expect(alertEmails(await runCheck(backend))).toHaveLength(1);
		expect(alertEmails(await runCheck(backend))).toHaveLength(0);

		await backend.mutation(internal.chatIngest.recordHeartbeat, {
			heartbeat: {
				connected: true,
				loggedOut: false,
				counts: { event: 0, congrats: 0, opinion: 0 },
				outcome: "done",
			},
			now: Date.now(),
		});
		const resolved = await runCheck(backend);
		expect(alertEmails(resolved)).toHaveLength(0);
		expect(alertEmails(resolved, FINE_AGAIN)).toHaveLength(1);
		expect(alertEmails(await runCheck(backend), FINE_AGAIN)).toHaveLength(
			0
		);
		const alert = await backend.run((context) =>
			context.db
				.query("opsAlerts")
				.withIndex("by_key", (range) =>
					range.eq("key", "chat-ingest-online")
				)
				.unique()
		);
		expect(alert?.fingerprint).toBe("");
	});

	it("alerts once when the bot reports it was logged out", async () => {
		const backend = await boardBackend();
		await reportHeartbeat(backend, { connected: false, loggedOut: true });
		expect(alertEmails(await runCheck(backend))).toHaveLength(1);
		expect(alertEmails(await runCheck(backend))).toHaveLength(0);
	});

	it("alerts once when the bot reports it lost the chat, and announces the return", async () => {
		const backend = await boardBackend();
		await reportHeartbeat(backend, { connected: false, loggedOut: false });
		expect(alertEmails(await runCheck(backend))).toHaveLength(1);
		expect(alertEmails(await runCheck(backend))).toHaveLength(0);
		await reportHeartbeat(backend, { connected: true, loggedOut: false });
		expect(alertEmails(await runCheck(backend), FINE_AGAIN)).toHaveLength(
			1
		);
	});

	it("says a week without messages may just be a quiet week, once", async () => {
		const backend = await boardBackend();
		await backend.mutation(internal.chatIngest.recordHeartbeat, {
			heartbeat: {
				connected: true,
				loggedOut: false,
				lastMessageAt: Date.now() - 8 * 86_400_000,
				counts: quietCounts,
				outcome: "done",
			},
			now: Date.now(),
		});
		const logs = await runCheck(backend);
		expect(
			alertEmails(logs, "Bot didn't see any chat message for a week")
		).toHaveLength(1);
		const [notice] = await backend.run((context) =>
			context.db.query("notifications").collect()
		);
		expect(JSON.stringify(notice)).toContain(
			"It may just be a quiet week."
		);
		expect(alertEmails(await runCheck(backend))).toHaveLength(0);
	});

	it("alerts again when silent turns into logged out", async () => {
		const backend = await boardBackend();
		await reportHeartbeat(backend, { connected: true, loggedOut: false });
		const silentAt = Date.now() + 49 * 3_600_000;
		vi.useFakeTimers({ toFake: ["Date"], now: silentAt });
		try {
			expect(alertEmails(await runCheck(backend))).toHaveLength(1);
			expect(alertEmails(await runCheck(backend))).toHaveLength(0);
			await reportHeartbeat(backend, {
				connected: false,
				loggedOut: true,
			});
			expect(alertEmails(await runCheck(backend))).toHaveLength(1);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe("purgeExpired", () => {
	it("deletes rejected and done suggestions past 30 days, undecided ones past 60 days, and keeps the rest", async () => {
		const backend = convexTest(schema, modules);
		const day = 86_400_000;
		const base = {
			kind: "congrats" as const,
			payload: {
				kind: "congrats" as const,
				congrats: {
					founderName: "Ada Example",
					quote: "We shipped",
					milestoneType: "launch",
				},
			},
			citedMessages: cited,
			confidence: 0.9,
			firstSeenAt: NOW - 500 * day,
		};
		const seed = [
			["old-rejected", "rejected", 31],
			["new-rejected", "rejected", 29],
			["old-done", "done", 31],
			["old-approved", "approved", 400],
		] as const;
		const pending = [
			["old-pending", 61],
			["new-pending", 59],
		] as const;
		await backend.run(async (context) => {
			for (const [sourceKey, status, age] of seed)
				await context.db.insert("chatSuggestions", {
					...base,
					sourceKey,
					status,
					decidedAt: NOW - age * day,
				});
			for (const [sourceKey, age] of pending)
				await context.db.insert("chatSuggestions", {
					...base,
					sourceKey,
					status: "pending",
					firstSeenAt: NOW - age * day,
				});
		});
		const result = await backend.mutation(
			internal.chatIngest.purgeExpired,
			{
				now: NOW,
			}
		);
		expect(result).toEqual({ count: 3 });
		const left = await backend.run((context) =>
			context.db.query("chatSuggestions").collect()
		);
		expect(
			left
				.map((row) => row.sourceKey)
				.toSorted((left, right) => left.localeCompare(right))
		).toEqual(["new-pending", "new-rejected", "old-approved"]);
	});

	it("asks for another batch when a batch is full", async () => {
		const backend = convexTest(schema, modules);
		const day = 86_400_000;
		await backend.run(async (context) => {
			for (let index = 0; index <= PURGE_BATCH; index++)
				await context.db.insert("chatSuggestions", {
					kind: "congrats",
					payload: {
						kind: "congrats",
						congrats: {
							founderName: "Ada Example",
							quote: "We shipped",
							milestoneType: "launch",
						},
					},
					citedMessages: cited,
					confidence: 0.9,
					firstSeenAt: NOW - 500 * day,
					sourceKey: `old-${String(index)}`,
					status: "rejected",
					decidedAt: NOW - 31 * day,
				});
		});
		const result = await backend.mutation(
			internal.chatIngest.purgeExpired,
			{ now: NOW }
		);
		expect(result).toEqual({ count: PURGE_BATCH, next: {} });
	});
});

describe("the bot's run in the system log", () => {
	it.each([
		["done", { outcome: "done", count: 3 }],
		[undefined, { outcome: "done", count: 3 }],
		["failed", { outcome: "failed", reason: "incomplete" }],
	] as const)(
		"logs a %s run once, and keeps its outcome out of the status row",
		async (outcome, details) => {
			const backend = convexTest(schema, modules);
			await backend.mutation(internal.chatIngest.recordHeartbeat, {
				heartbeat: {
					connected: true,
					loggedOut: false,
					counts: { event: 1, congrats: 2, opinion: 0 },
					...(outcome !== undefined && { outcome }),
				},
				now: NOW,
			});
			const shapes = await activityShapes(backend);
			expect(shapes).toMatchObject([
				{ kind: "system.job_run", actor: "system" },
			]);
			expect(shapes[0]?.details).toEqual({
				type: "job",
				job: "chatBot",
				...details,
			});
			const status = await backend.run((context) =>
				context.db.query("chatIngestStatus").first()
			);
			expect(status).not.toHaveProperty("outcome");
		}
	);
});

// --- Pictures: the bot's picture lands on the pending event with its key, and a
// re-post keeps it. A follow-up row has its own.

const PICTURE_EVENT = {
	kind: "event" as const,
	sourceKey: "event:picture",
	confidence: 0.9,
	citedMessages: [
		{
			messageId: "pic-1",
			sentAt: 1_000,
			senderName: "Ada Example",
			text: "Demo night Thursday",
		},
	],
	payload: {
		name: "Demo night",
		date: "2026-12-03",
		startTime: "18:30",
		endTime: "20:30",
		eventKind: "new" as const,
		dateAgreed: true,
		timeGuessed: false,
		atJfloorScore: 0.9,
	},
};

async function storeImage(
	backend: ReturnType<typeof convexTest>,
	type = "image/png"
) {
	return backend.run((context) =>
		context.storage.store(new Blob(["img"], { type }))
	);
}

async function blobStillExists(
	backend: ReturnType<typeof convexTest>,
	fileId: Id<"_storage">
) {
	return backend.run((context) =>
		context.db.system.get("_storage", fileId).then((file) => file !== null)
	);
}

describe("attachPicture", () => {
	it("attaches the image to the pending event with that key and answers attached", async () => {
		const backend = convexTest(schema, modules);
		await backend.mutation(internal.chatIngest.upsertSuggestions, {
			suggestions: [PICTURE_EVENT],
			now: 1,
		});
		const fileId = await storeImage(backend);
		await expect(
			backend.mutation(internal.chatPictures.attachPicture, {
				sourceKey: PICTURE_EVENT.sourceKey,
				fileId,
			})
		).resolves.toBe("attached");
		const row = await backend.run((context) =>
			context.db
				.query("chatSuggestions")
				.withIndex("by_sourceKey", (range) =>
					range.eq("sourceKey", PICTURE_EVENT.sourceKey)
				)
				.first()
		);
		expect(row?.pictureId).toBe(fileId);
	});
	it("replaces an earlier picture and deletes the blob it replaced", async () => {
		const backend = convexTest(schema, modules);
		await backend.mutation(internal.chatIngest.upsertSuggestions, {
			suggestions: [PICTURE_EVENT],
			now: 1,
		});
		const first = await storeImage(backend);
		const second = await storeImage(backend);
		await backend.mutation(internal.chatPictures.attachPicture, {
			sourceKey: PICTURE_EVENT.sourceKey,
			fileId: first,
		});
		await backend.mutation(internal.chatPictures.attachPicture, {
			sourceKey: PICTURE_EVENT.sourceKey,
			fileId: second,
		});
		expect(await blobStillExists(backend, first)).toBe(false);
		expect(await blobStillExists(backend, second)).toBe(true);
	});
	it("deletes the file and answers unwanted when no pending event has the key", async () => {
		const backend = convexTest(schema, modules);
		const fileId = await storeImage(backend);
		await expect(
			backend.mutation(internal.chatPictures.attachPicture, {
				sourceKey: "event:nobody",
				fileId,
			})
		).resolves.toBe("unwanted");
		expect(await blobStillExists(backend, fileId)).toBe(false);
	});
	it("deletes the file and answers unwanted once the board has decided the event", async () => {
		const backend = convexTest(schema, modules);
		await backend.mutation(internal.chatIngest.upsertSuggestions, {
			suggestions: [PICTURE_EVENT],
			now: 1,
		});
		await backend.run(async (context) => {
			const row = await context.db.query("chatSuggestions").first();
			if (row) await context.db.patch(row._id, { status: "rejected" });
		});
		const fileId = await storeImage(backend);
		await expect(
			backend.mutation(internal.chatPictures.attachPicture, {
				sourceKey: PICTURE_EVENT.sourceKey,
				fileId,
			})
		).resolves.toBe("unwanted");
		expect(await blobStillExists(backend, fileId)).toBe(false);
	});
	it("deletes the file and answers invalid when it is not an image the TV takes", async () => {
		const backend = convexTest(schema, modules);
		await backend.mutation(internal.chatIngest.upsertSuggestions, {
			suggestions: [PICTURE_EVENT],
			now: 1,
		});
		const fileId = await storeImage(backend, "text/plain");
		await expect(
			backend.mutation(internal.chatPictures.attachPicture, {
				sourceKey: PICTURE_EVENT.sourceKey,
				fileId,
			})
		).resolves.toBe("invalid");
		expect(await blobStillExists(backend, fileId)).toBe(false);
	});
});

describe("a re-post keeps the picture", () => {
	it("keeps the row's picture when the bot posts the same suggestion again", async () => {
		const backend = convexTest(schema, modules);
		await backend.mutation(internal.chatIngest.upsertSuggestions, {
			suggestions: [PICTURE_EVENT],
			now: 1,
		});
		const fileId = await storeImage(backend);
		await backend.mutation(internal.chatPictures.attachPicture, {
			sourceKey: PICTURE_EVENT.sourceKey,
			fileId,
		});
		await backend.mutation(internal.chatIngest.upsertSuggestions, {
			suggestions: [
				{
					...PICTURE_EVENT,
					payload: {
						...PICTURE_EVENT.payload,
						name: "Demo night, late",
					},
				},
			],
			now: 2,
		});
		const rows = await backend.run((context) =>
			context.db.query("chatSuggestions").collect()
		);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.pictureId).toBe(fileId);
		expect(rows[0]?.payload).toMatchObject({
			event: { name: "Demo night, late" },
		});
		expect(await blobStillExists(backend, fileId)).toBe(true);
	});
});

describe("reclassified protection and feedback retention", () => {
	it("upsertSuggestions skips updating a row that the board reclassified", async () => {
		const backend = convexTest(schema, modules);
		await backend.mutation(internal.chatIngest.upsertSuggestions, {
			suggestions: [PICTURE_EVENT],
			now: 1,
		});
		const row = await backend.run((context) =>
			context.db.query("chatSuggestions").first()
		);
		await backend.run((context) =>
			context.db.patch(row!._id, {
				kind: "opinion",
				originalKind: "event",
				reclassifiedAt: 2,
				payload: { kind: "opinion", opinion: { title: "Board title" } },
			})
		);
		const result = await backend.mutation(
			internal.chatIngest.upsertSuggestions,
			{
				suggestions: [
					{
						...PICTURE_EVENT,
						payload: {
							...PICTURE_EVENT.payload,
							name: "Bot overwrite attempt",
						},
					},
				],
				now: 3,
			}
		);
		expect(result).toEqual({ inserted: 0, updated: 0 });
		const after = await backend.run((context) => context.db.get(row!._id));
		expect(after?.kind).toBe("opinion");
		expect(after?.payload).toEqual({
			kind: "opinion",
			opinion: { title: "Board title" },
		});
	});

	it("purgeExpired removes chatFeedback rows older than 90 days and keeps recent ones", async () => {
		const backend = convexTest(schema, modules);
		const ninetyOneDays = 91 * 24 * 60 * 60 * 1000;
		const oldId = await backend.run((context) =>
			context.db.insert("chatFeedback", {
				sourceKey: "old",
				messageIds: ["m1"],
				signal: "rejected",
				originalKind: "event",
				correctedKind: "none",
				excerpt: "Old feedback",
				recordedAt: NOW - ninetyOneDays,
			})
		);
		const freshId = await backend.run((context) =>
			context.db.insert("chatFeedback", {
				sourceKey: "fresh",
				messageIds: ["m2"],
				signal: "locationEdited",
				originalKind: "event",
				correctedKind: "event",
				correctedLocation: "Impact Hub Zürich",
				excerpt: "Recent feedback",
				recordedAt: NOW - 1000,
			})
		);
		await backend.mutation(internal.chatIngest.purgeExpired, { now: NOW });
		expect(
			await backend.run((context) => context.db.get(oldId))
		).toBeNull();
		expect(
			await backend.run((context) => context.db.get(freshId))
		).not.toBeNull();
	});

	it("readFeedback scans all locationEdited rows in the 90-day window even past 500 newer feedback rows", async () => {
		const backend = convexTest(schema, modules);
		const eightyDays = 80 * 24 * 60 * 60 * 1000;
		await backend.run(async (context) => {
			await context.db.insert("chatFeedback", {
				sourceKey: "older-partner",
				messageIds: ["m-old"],
				signal: "locationEdited",
				originalKind: "event",
				correctedKind: "event",
				correctedLocation: "Technopark Zürich",
				excerpt: "Older partner venue",
				recordedAt: NOW - eightyDays,
			});
			for (let index = 0; index < 505; index += 1) {
				await context.db.insert("chatFeedback", {
					sourceKey: `reject-${index}`,
					messageIds: [`m-${index}`],
					signal: "rejected",
					originalKind: "event",
					correctedKind: "none",
					excerpt: "Noise",
					recordedAt: NOW - 10_000 + index,
				});
			}
		});
		const pull = await backend.query(internal.chatIngest.readFeedback, {
			since: NOW - 1000,
			now: NOW,
		});
		expect(pull.partnerVenues).toContain("Technopark Zürich");
		expect(pull.feedback.length).toBeLessThanOrEqual(100);
	});
});
