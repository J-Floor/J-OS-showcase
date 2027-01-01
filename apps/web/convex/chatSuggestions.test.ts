import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { activityRowShape } from "../test-stubs/activityRowShape.ts";
import { withAuthComponents } from "../test-stubs/authComponents.ts";
import { someoneIn } from "../test-stubs/someoneIn.ts";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { CONGRATS_TV_MS, OPINION_TV_MS } from "./lib/chat/constants.ts";
import { SITE_TIMEZONE, zonedLocalFromEpoch } from "./lib/time.ts";
import { parseConfigXml, serializeConfig } from "./lib/tv/configXml.ts";
import { TV_LIMITS } from "./lib/tv/constants.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

const NOW = Date.now();
const DAY = 24 * 60 * 60 * 1000;

const cited = [
	{
		messageId: "msg-a",
		sentAt: NOW - 1000,
		senderName: "Ada Example",
		text: "Demo night Thursday 18:30 at J floor",
	},
];

function eventSuggestion(
	key: string,
	eventKind: "new" | "change" | "cancel" = "new"
) {
	return {
		kind: "event" as const,
		sourceKey: `event:${key}`,
		confidence: 0.9,
		citedMessages: cited,
		payload: {
			name: "Demo night",
			date: "2026-12-03",
			startTime: "18:30",
			endTime: "20:30",
			eventKind,
			dateAgreed: true,
			timeGuessed: false,
			atJfloorScore: 0.9,
		},
	};
}

const congrats = {
	kind: "congrats" as const,
	sourceKey: "congrats:msg-b",
	confidence: 0.8,
	citedMessages: cited,
	payload: {
		founderName: "Ada Example",
		quote: "We closed our first round",
		ask: "intro to investors",
		milestoneType: "funding",
	},
};

const opinion = {
	kind: "opinion" as const,
	sourceKey: "opinion:msg-c",
	confidence: 0.7,
	// An approved opinion keeps at least two messages.
	citedMessages: [
		...cited,
		{
			messageId: "msg-c2",
			sentAt: NOW - 500,
			senderName: "Bo Example",
			text: "Spaces win on every screen",
		},
	],
	payload: { title: "Tabs beat spaces" },
};

async function seed(
	suggestions: (
		| ReturnType<typeof eventSuggestion>
		| typeof congrats
		| typeof opinion
	)[]
) {
	const backend = convexTest(schema, modules);
	const asBoard = await someoneIn("board").signsInTo(backend);
	const asMember = await someoneIn("member").signsInTo(backend);
	await backend.mutation(internal.chatIngest.upsertSuggestions, {
		suggestions,
		now: NOW,
	});
	const rows = await backend.run((context) =>
		context.db.query("chatSuggestions").collect()
	);
	function byKind(kind: string) {
		const row = rows.find((candidate) => candidate.kind === kind);
		if (!row) throw new Error(`no ${kind} row seeded`);
		return row._id;
	}
	return {
		backend,
		boardId: asBoard.id,
		byKind,
		asBoard,
		asMember,
	};
}

const startsAt = NOW + 3 * DAY;
const endsAt = startsAt + 2 * 60 * 60 * 1000;
const times = {
	startsAtLocal: zonedLocalFromEpoch(startsAt, SITE_TIMEZONE),
	endsAtLocal: zonedLocalFromEpoch(endsAt, SITE_TIMEZONE),
};

describe("list", () => {
	it("refuses a member and gives a board member the pending rows", async () => {
		const { asBoard, asMember } = await seed([
			eventSuggestion("a"),
			congrats,
		]);
		await expect(
			asMember.query(api.chatSuggestions.list, {})
		).toBeRefusedAs("Forbidden");
		const rows = await asBoard.query(api.chatSuggestions.list, {
			status: "pending",
		});
		expect(rows).toHaveLength(2);
		const pendingEvents = await asBoard.query(
			api.chatSuggestions.listPendingEvents,
			{}
		);
		expect(pendingEvents.map((row) => row.kind)).toEqual(["event"]);
	});
});

describe("list order", () => {
	it("returns the newest first-seen suggestion first", async () => {
		const { backend, asBoard } = await seed([congrats, opinion]);
		const rows = await backend.run((context) =>
			context.db.query("chatSuggestions").collect()
		);
		await backend.run(async (context) => {
			for (const row of rows)
				await context.db.patch(row._id, {
					firstSeenAt: row.kind === "opinion" ? NOW + 10 : NOW,
				});
		});
		const listed = await asBoard.query(api.chatSuggestions.list, {
			status: "pending",
		});
		expect(listed.map((row) => row.kind)).toEqual(["opinion", "congrats"]);
	});
});

describe("approveEvent", () => {
	it("creates the edited event, marks the suggestion approved and schedules reminders", async () => {
		const { backend, boardId, byKind, asBoard } = await seed([
			eventSuggestion("a"),
		]);
		const id = byKind("event");
		const eventId = await asBoard.mutation(
			api.chatSuggestions.approveEvent,
			{
				id,
				name: "Edited demo night",
				...times,
			}
		);
		const created = await backend.run((context) => context.db.get(eventId));
		expect(created).toMatchObject({
			name: "Edited demo night",
			...times,
			createdBy: boardId,
		});
		expect(created?.showOnTv).toBeUndefined();
		const row = await backend.run((context) => context.db.get(id));
		expect(row).toMatchObject({
			status: "approved",
			decidedBy: boardId,
			eventId,
			citedMessages: [],
		});
		expect(row?.decidedAt).toBeTypeOf("number");
		const jobs = await backend.run((context) =>
			context.db.system.query("_scheduled_functions").collect()
		);
		const reminders = jobs.filter((job) =>
			job.name.startsWith("notify/eventReminders:")
		);
		expect(
			reminders
				.map((job) => job.name)
				.toSorted((first, second) => first.localeCompare(second))
		).toEqual([
			"notify/eventReminders:endingSoon",
			"notify/eventReminders:startingSoon",
		]);
		const starting = reminders.find((job) =>
			job.name.endsWith("startingSoon")
		);
		const ending = reminders.find((job) => job.name.endsWith("endingSoon"));
		expect(starting?.args).toEqual([{ eventId, startsAt }]);
		expect(ending?.args).toEqual([{ eventId, endsAt }]);
	});

	it("refuses a congrats suggestion", async () => {
		const { byKind, asBoard } = await seed([congrats]);
		await expect(
			asBoard.mutation(api.chatSuggestions.approveEvent, {
				id: byKind("congrats"),
				name: "x",
				...times,
			})
		).toBeRefusedAs("SuggestionWrongKind");
	});

	it("refuses an empty start or end and leaves the suggestion pending", async () => {
		const { backend, byKind, asBoard } = await seed([eventSuggestion("a")]);
		const id = byKind("event");
		for (const missing of [{ startsAtLocal: "" }, { endsAtLocal: " " }])
			await expect(
				asBoard.mutation(api.chatSuggestions.approveEvent, {
					id,
					name: "x",
					...times,
					...missing,
				})
			).toBeRefusedAs("SuggestionTimesMissing");
		const row = await backend.run((context) => context.db.get(id));
		expect(row?.status).toBe("pending");
	});

	it("refuses a suggestion that is already decided", async () => {
		const { byKind, asBoard } = await seed([eventSuggestion("a")]);
		const id = byKind("event");
		await asBoard.mutation(api.chatSuggestions.reject, { id });
		await expect(
			asBoard.mutation(api.chatSuggestions.approveEvent, {
				id,
				name: "x",
				...times,
			})
		).toBeRefusedAs("SuggestionAlreadyDecided");
	});
});

describe("approveEvent description", () => {
	it("stores the approved description trimmed, and a blank one as absent", async () => {
		const { backend, byKind, asBoard } = await seed([eventSuggestion("a")]);
		const id = byKind("event");
		const eventId = await asBoard.mutation(
			api.chatSuggestions.approveEvent,
			{
				id,
				name: "Demo night",
				description: "  Doors at 18:00  ",
				...times,
			}
		);
		const created = await backend.run((context) => context.db.get(eventId));
		expect(created?.description).toBe("Doors at 18:00");
	});

	it("drops a whitespace-only description", async () => {
		const { backend, byKind, asBoard } = await seed([eventSuggestion("a")]);
		const id = byKind("event");
		const eventId = await asBoard.mutation(
			api.chatSuggestions.approveEvent,
			{ id, name: "Demo night", description: "   ", ...times }
		);
		const created = await backend.run((context) => context.db.get(eventId));
		expect(created?.description).toBeUndefined();
	});
});

describe("approve", () => {
	it("drops an ask the board removed", async () => {
		const { backend, byKind, asBoard } = await seed([congrats]);
		const id = byKind("congrats");
		await asBoard.mutation(api.chatSuggestions.approve, {
			id,
			congrats: { founderName: "Ada E.", quote: "q" },
		});
		const row = await backend.run((context) => context.db.get(id));
		expect(row?.payload).toEqual({
			kind: "congrats",
			congrats: {
				milestoneType: "funding",
				founderName: "Ada E.",
				quote: "q",
			},
		});
	});

	it("refuses an over-long quote or ask", async () => {
		const { byKind, asBoard } = await seed([congrats]);
		const id = byKind("congrats");
		const long = "x".repeat(1001);
		await expect(
			asBoard.mutation(api.chatSuggestions.approve, {
				id,
				congrats: { founderName: "A", quote: long },
			})
		).toBeRefusedAs("FieldTooLong");
		await expect(
			asBoard.mutation(api.chatSuggestions.approve, {
				id,
				congrats: { founderName: "A", quote: "q", ask: long },
			})
		).toBeRefusedAs("FieldTooLong");
	});

	it("drops an empty ask", async () => {
		const { backend, byKind, asBoard } = await seed([congrats]);
		const id = byKind("congrats");
		await asBoard.mutation(api.chatSuggestions.approve, {
			id,
			congrats: { founderName: "Ada E.", quote: "q", ask: "" },
		});
		const row = await backend.run((context) => context.db.get(id));
		expect(row?.payload).not.toHaveProperty("congrats.ask");
		expect(row?.status).toBe("approved");
	});

	it("stores the edited congrats and keeps the cited messages", async () => {
		const { backend, boardId, byKind, asBoard } = await seed([congrats]);
		const id = byKind("congrats");
		await asBoard.mutation(api.chatSuggestions.approve, {
			id,
			congrats: {
				founderName: "Ada E.",
				quote: "We closed round one",
				ask: "a warm intro",
			},
		});
		const row = await backend.run((context) => context.db.get(id));
		expect(row).toMatchObject({
			status: "approved",
			decidedBy: boardId,
			citedMessages: cited,
			payload: {
				kind: "congrats",
				congrats: {
					founderName: "Ada E.",
					quote: "We closed round one",
					ask: "a warm intro",
					milestoneType: "funding",
				},
			},
		});
	});

	it("stores the edited opinion title", async () => {
		const { backend, byKind, asBoard } = await seed([opinion]);
		const id = byKind("opinion");
		await asBoard.mutation(api.chatSuggestions.approve, {
			id,
			opinion: await keepingAll(backend, id, "Spaces beat tabs"),
		});
		const row = await backend.run((context) => context.db.get(id));
		expect(row).toMatchObject({
			status: "approved",
			payload: {
				kind: "opinion",
				opinion: { title: "Spaces beat tabs" },
			},
		});
	});
});

describe("reject and markDone", () => {
	it("reject sets the status and decidedAt", async () => {
		const { backend, boardId, byKind, asBoard } = await seed([opinion]);
		const id = byKind("opinion");
		await asBoard.mutation(api.chatSuggestions.reject, { id });
		const row = await backend.run((context) => context.db.get(id));
		expect(row?.status).toBe("rejected");
		expect(row?.decidedBy).toBe(boardId);
		expect(row?.decidedAt).toBeTypeOf("number");
	});

	it("markDone accepts a change or cancel event suggestion only", async () => {
		const { backend, asBoard } = await seed([
			eventSuggestion("new", "new"),
			eventSuggestion("change", "change"),
			eventSuggestion("cancel", "cancel"),
			opinion,
		]);
		const rows = await backend.run((context) =>
			context.db.query("chatSuggestions").collect()
		);
		function idOf(sourceKey: string) {
			const row = rows.find(
				(candidate) => candidate.sourceKey === sourceKey
			);
			if (!row) throw new Error(`missing ${sourceKey}`);
			return row._id;
		}
		for (const key of ["event:new", "opinion:msg-c"])
			await expect(
				asBoard.mutation(api.chatSuggestions.markDone, {
					id: idOf(key),
				})
			).toBeRefusedAs("SuggestionWrongKind");
		for (const key of ["event:change", "event:cancel"]) {
			await asBoard.mutation(api.chatSuggestions.markDone, {
				id: idOf(key),
			});
			const row = await backend.run((context) =>
				context.db.get(idOf(key))
			);
			expect(row?.status).toBe("done");
		}
	});
});

describe("remove", () => {
	it("refuses an approved event suggestion", async () => {
		const { byKind, asBoard } = await seed([eventSuggestion("a")]);
		const id = byKind("event");
		await asBoard.mutation(api.chatSuggestions.approveEvent, {
			id,
			name: "x",
			...times,
		});
		await expect(
			asBoard.mutation(api.chatSuggestions.remove, { id })
		).toBeRefusedAs("SuggestionWrongKind");
	});

	it("deletes an approved congrats or opinion and refuses a pending one", async () => {
		const { backend, byKind, asBoard } = await seed([congrats, opinion]);
		const congratsId = byKind("congrats");
		const opinionId = byKind("opinion");
		await expect(
			asBoard.mutation(api.chatSuggestions.remove, { id: congratsId })
		).toBeRefusedAs("SuggestionWrongKind");
		await asBoard.mutation(api.chatSuggestions.approve, {
			id: congratsId,
			congrats: { founderName: "Ada Example", quote: "q" },
		});
		await asBoard.mutation(api.chatSuggestions.approve, {
			id: opinionId,
			opinion: await keepingAll(backend, opinionId, "Tabs beat spaces"),
		});
		await asBoard.mutation(api.chatSuggestions.remove, { id: congratsId });
		await asBoard.mutation(api.chatSuggestions.remove, { id: opinionId });
		const rows = await backend.run((context) =>
			context.db.query("chatSuggestions").collect()
		);
		expect(rows).toHaveLength(0);
	});
});

async function approved() {
	const seeded = await seed([eventSuggestion("a")]);
	const eventId = await seeded.asBoard.mutation(
		api.chatSuggestions.approveEvent,
		{ id: seeded.byKind("event"), name: "Demo night", ...times }
	);
	return { ...seeded, eventId };
}

function byKey(
	backend: Awaited<ReturnType<typeof seed>>["backend"],
	sourceKey: string
) {
	return backend.run((context) =>
		context.db
			.query("chatSuggestions")
			.withIndex("by_sourceKey", (range) =>
				range.eq("sourceKey", sourceKey)
			)
			.first()
	);
}

describe("follow-ups of an approved event", () => {
	const later = {
		messageId: "msg-z",
		sentAt: NOW + 2000,
		senderName: "Ada Example",
		text: "Demo night moves to 19:00",
	};
	// The newest message comes first, so the key must follow send time, not order.
	function followUp(eventKind: "new" | "change" | "cancel", name: string) {
		const base = eventSuggestion("a", eventKind);
		return {
			...base,
			citedMessages: [later, ...cited],
			payload: { ...base.payload, name },
		};
	}

	function post(
		backend: Awaited<ReturnType<typeof seed>>["backend"],
		suggestion: ReturnType<typeof followUp>
	) {
		return backend.mutation(internal.chatIngest.upsertSuggestions, {
			suggestions: [suggestion],
			now: NOW + 1,
		});
	}

	it("adds a change as a new pending row keyed by its newest message and pointing at the event", async () => {
		const { backend, eventId } = await approved();
		expect(await post(backend, followUp("change", "Moved"))).toEqual({
			inserted: 1,
			updated: 0,
		});
		const row = await byKey(backend, "event:a#msg-z");
		expect(row).toMatchObject({
			status: "pending",
			payload: {
				kind: "event",
				event: {
					name: "Moved",
					eventKind: "change",
					matchedEventId: eventId,
				},
			},
		});
		const original = await byKey(backend, "event:a");
		expect(original?.status).toBe("approved");
	});

	it("updates the same follow-up on a re-post instead of adding another", async () => {
		const { backend } = await approved();
		await post(backend, followUp("cancel", "Called off"));
		expect(
			await post(backend, followUp("cancel", "Called off v2"))
		).toEqual({ inserted: 0, updated: 1 });
		const rows = await backend.run((context) =>
			context.db.query("chatSuggestions").collect()
		);
		expect(rows).toHaveLength(2);
		const row = await byKey(backend, "event:a#msg-z");
		expect(row?.payload).toMatchObject({
			event: { name: "Called off v2" },
		});
	});

	it("leaves a handled follow-up alone on a re-post", async () => {
		const { backend, asBoard } = await approved();
		await post(backend, followUp("change", "Moved"));
		const row = await byKey(backend, "event:a#msg-z");
		if (!row) throw new Error("no follow-up");
		await asBoard.mutation(api.chatSuggestions.markDone, { id: row._id });
		expect(await post(backend, followUp("change", "Moved again"))).toEqual({
			inserted: 0,
			updated: 0,
		});
		const after = await byKey(backend, "event:a#msg-z");
		expect(after?.status).toBe("done");
	});

	it("keys a tie in send time by message id, whatever the order", async () => {
		const { backend } = await approved();
		const tied = { ...later, messageId: "msg-y", sentAt: later.sentAt };
		const base = followUp("change", "Moved");
		await post(backend, { ...base, citedMessages: [tied, later] });
		expect(
			await post(backend, { ...base, citedMessages: [later, tied] })
		).toEqual({ inserted: 0, updated: 1 });
		expect(await byKey(backend, "event:a#msg-z")).not.toBeNull();
	});

	it("drops a new re-announcement of the approved event", async () => {
		const { backend } = await approved();
		expect(await post(backend, followUp("new", "Demo night"))).toEqual({
			inserted: 0,
			updated: 0,
		});
	});

	it("leaves out the link when the approved event is gone", async () => {
		const { backend, eventId } = await approved();
		await backend.run((context) => context.db.delete(eventId));
		await post(backend, followUp("change", "Moved"));
		const row = await byKey(backend, "event:a#msg-z");
		expect(row?.status).toBe("pending");
		expect(row?.payload).not.toHaveProperty("event.matchedEventId");
	});
});

async function loggedCount(backend: TestConvex<typeof schema>) {
	const rows = await loggedRows(backend);
	return rows.length;
}

/** Every row the decisions wrote. The seed's own `system.*` rows are left out. */
async function loggedRows(backend: TestConvex<typeof schema>) {
	const rows = await backend.run((context) =>
		context.db.query("activityLog").collect()
	);
	return rows
		.filter((row) => !row.kind.startsWith("system."))
		.map((row) => activityRowShape(row));
}

describe("suggestion decisions in the activity log", () => {
	it("approveEvent logs one approved row linked to the new event, and no event.created", async () => {
		const {
			backend,
			boardId: actor,
			byKind,
			asBoard,
		} = await seed([eventSuggestion("a")]);
		const id = byKind("event");
		const eventId = await asBoard.mutation(
			api.chatSuggestions.approveEvent,
			{
				id,
				name: "Demo night",
				...times,
			}
		);
		expect(await loggedRows(backend)).toEqual([
			{
				kind: "chatSuggestion.approved",
				actor: "person",
				actorId: actor,
				personId: undefined,
				entity: `chatSuggestions:${id}`,
				related: `events:${eventId}`,
				label: "Demo night",
				details: { type: "chat", suggestionKind: "event" },
			},
		]);
	});

	it("approve of a congrats logs the milestone label and never the founder, quote or ask", async () => {
		const {
			backend,
			boardId: actor,
			byKind,
			asBoard,
		} = await seed([congrats]);
		const id = byKind("congrats");
		await asBoard.mutation(api.chatSuggestions.approve, {
			id,
			congrats: {
				founderName: "Jane Example",
				quote: "Our private quote",
				ask: "Our private ask",
			},
		});
		const rows = await loggedRows(backend);
		expect(rows).toEqual([
			{
				kind: "chatSuggestion.approved",
				actor: "person",
				actorId: actor,
				personId: undefined,
				entity: `chatSuggestions:${id}`,
				related: undefined,
				label: "Congrats suggestion: funding",
				details: { type: "chat", suggestionKind: "congrats" },
			},
		]);
		const text = JSON.stringify(rows);
		expect(text).not.toContain("Jane Example");
		expect(text).not.toContain("Our private quote");
		expect(text).not.toContain("Our private ask");
	});

	it("approve of an opinion logs the edited title", async () => {
		const {
			backend,
			boardId: actor,
			byKind,
			asBoard,
		} = await seed([opinion]);
		const id = byKind("opinion");
		await asBoard.mutation(api.chatSuggestions.approve, {
			id,
			opinion: await keepingAll(backend, id, "Tabs beat spaces, edited"),
		});
		expect(await loggedRows(backend)).toEqual([
			{
				kind: "chatSuggestion.approved",
				actor: "person",
				actorId: actor,
				personId: undefined,
				entity: `chatSuggestions:${id}`,
				related: undefined,
				label: "Tabs beat spaces, edited",
				details: { type: "chat", suggestionKind: "opinion" },
			},
		]);
	});

	it("reject logs the label from the stored payload", async () => {
		const {
			backend,
			boardId: actor,
			byKind,
			asBoard,
		} = await seed([opinion]);
		const id = byKind("opinion");
		await asBoard.mutation(api.chatSuggestions.reject, { id });
		expect(await loggedRows(backend)).toEqual([
			{
				kind: "chatSuggestion.rejected",
				actor: "person",
				actorId: actor,
				personId: undefined,
				entity: `chatSuggestions:${id}`,
				related: undefined,
				label: "Tabs beat spaces",
				details: { type: "chat", suggestionKind: "opinion" },
			},
		]);
	});

	it("markDone logs a done row for a change suggestion", async () => {
		const {
			backend,
			boardId: actor,
			byKind,
			asBoard,
		} = await seed([eventSuggestion("b", "change")]);
		const id = byKind("event");
		await asBoard.mutation(api.chatSuggestions.markDone, { id });
		expect(await loggedRows(backend)).toEqual([
			{
				kind: "chatSuggestion.done",
				actor: "person",
				actorId: actor,
				personId: undefined,
				entity: `chatSuggestions:${id}`,
				related: undefined,
				label: "Demo night",
				details: { type: "chat", suggestionKind: "event" },
			},
		]);
	});

	it("remove logs the deleted row's label, read before the delete", async () => {
		const { backend, byKind, asBoard } = await seed([congrats]);
		const id = byKind("congrats");
		await asBoard.mutation(api.chatSuggestions.approve, {
			id,
			congrats: { founderName: "Jane Example", quote: "Quote" },
		});
		const before = await loggedCount(backend);
		await asBoard.mutation(api.chatSuggestions.remove, { id });
		const rows = await loggedRows(backend);
		expect(rows.slice(before)).toEqual([
			expect.objectContaining({
				kind: "chatSuggestion.deleted",
				entity: `chatSuggestions:${id}`,
				label: "Congrats suggestion: funding",
				details: { type: "chat", suggestionKind: "congrats" },
			}),
		]);
	});

	it("a refused decision logs nothing", async () => {
		const { backend, byKind, asBoard } = await seed([opinion]);
		const id = byKind("opinion");
		await asBoard.mutation(api.chatSuggestions.reject, { id });
		const before = await loggedCount(backend);
		await expect(
			asBoard.mutation(api.chatSuggestions.reject, { id })
		).toBeRefusedAs("SuggestionAlreadyDecided");
		expect(await loggedRows(backend)).toHaveLength(before);
	});
});

// An opinion whose thread the board can cut: a doubted message, a link, and
// a name that must never reach the TV's page.
type Thread = {
	messageId: string;
	sentAt: number;
	senderName: string;
	speaker: number;
	text: string;
	isDoubted?: boolean;
};

const thread: Thread[] = [
	{
		messageId: "msg-1",
		sentAt: NOW - 3000,
		senderName: "Ada Example",
		speaker: 0,
		text: "We should ship the slides first. Then we talk.",
	},
	{
		messageId: "msg-2",
		sentAt: NOW - 2000,
		senderName: "Bo Example",
		speaker: 1,
		text: "Maybe not, dunno",
		isDoubted: true,
	},
	{
		messageId: "msg-3",
		sentAt: NOW - 1000,
		senderName: "Bo Example",
		speaker: 1,
		text: "Ship it, see https://example.com/post",
	},
];

async function seedThread(messages: Thread[] = thread) {
	const backend = convexTest(schema, modules);
	const asBoard = await someoneIn("board").signsInTo(backend);
	await backend.mutation(internal.chatIngest.upsertSuggestions, {
		suggestions: [{ ...opinion, citedMessages: messages }],
		now: NOW,
	});
	const rows = await backend.run((context) =>
		context.db.query("chatSuggestions").collect()
	);
	return { backend, asBoard, id: rows[0]._id };
}

function rowOf(backend: TestConvex<typeof schema>, id: Id<"chatSuggestions">) {
	return backend.run((context) => context.db.get(id));
}

/** Config slides, owned or manual, as the pack's config.xml holds them. */
async function slidesOf(backend: TestConvex<typeof schema>) {
	const row = await backend.run((context) =>
		context.db.query("tvConfig").first()
	);
	const parsed = parseConfigXml(row?.xml ?? "");
	return parsed.isOk() ? parsed.value.slides : [];
}

async function chatSlidesOf(backend: TestConvex<typeof schema>) {
	const slides = await slidesOf(backend);
	return slides.filter((slide) => slide.source === "chat");
}

async function statusOf(
	backend: TestConvex<typeof schema>,
	id: Id<"chatSuggestions">
) {
	const row = await rowOf(backend, id);
	return row?.status;
}

function pendingSyncJobs(backend: TestConvex<typeof schema>) {
	return backend.run(async (context) => {
		const jobs = await context.db.system
			.query("_scheduled_functions")
			.collect();
		return jobs.filter(
			(job) =>
				job.name === "tvChat:syncChatSlide" &&
				job.state.kind === "pending"
		);
	});
}

/** An approval that keeps every message as it is. */
async function keepingAll(
	backend: TestConvex<typeof schema>,
	id: Id<"chatSuggestions">,
	title: string
) {
	const row = await backend.run((context) => context.db.get(id));
	const messages = (row?.citedMessages ?? []).map(({ messageId, text }) => ({
		messageId,
		text,
	}));
	return { title, messages };
}

describe("approve an opinion onto the TV", () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ["setTimeout"] });
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("keeps only the kept messages, with the cut text and no doubt flag", async () => {
		const { backend, asBoard, id } = await seedThread();
		await asBoard.mutation(api.chatSuggestions.approve, {
			id,
			opinion: {
				title: "Ship the slides",
				messages: [
					{
						messageId: "msg-1",
						text: "We should ship the slides first. …",
					},
					{ messageId: "msg-3", text: "Ship it …" },
				],
			},
		});
		const row = await rowOf(backend, id);
		expect(row).toMatchObject({ status: "approved" });
		expect(row?.tvUntil).toBe((row?.decidedAt ?? 0) + OPINION_TV_MS);
		expect(row?.citedMessages).toEqual([
			{
				messageId: "msg-1",
				sentAt: NOW - 3000,
				senderName: "Ada Example",
				speaker: 0,
				text: "We should ship the slides first. …",
			},
			{
				messageId: "msg-3",
				sentAt: NOW - 1000,
				senderName: "Bo Example",
				speaker: 1,
				text: "Ship it …",
			},
		]);
	});

	it("refuses a call without messages, as an older app build sends it", async () => {
		const { backend, asBoard, id } = await seedThread();
		await expect(
			asBoard.mutation(api.chatSuggestions.approve, {
				id,
				opinion: { title: "Tabs beat spaces" } as never,
			})
		).rejects.toThrow("messages");
		const row = await rowOf(backend, id);
		expect(row?.status).toBe("pending");
		expect(row?.citedMessages).toHaveLength(3);
	});

	it("schedules the TV sync for the opinion, by name and args", async () => {
		const { backend, asBoard, id } = await seedThread();
		expect(await pendingSyncJobs(backend)).toEqual([]);
		await asBoard.mutation(api.chatSuggestions.approve, {
			id,
			opinion: await keepingAll(backend, id, "Tabs beat spaces"),
		});
		const scheduled = await pendingSyncJobs(backend);
		expect(scheduled.map((job): unknown => job.args)).toEqual([
			[{ suggestionId: id }],
		]);
	});

	it("refuses fewer than two kept messages and leaves the row pending", async () => {
		const { backend, asBoard, id } = await seedThread();
		await expect(
			asBoard.mutation(api.chatSuggestions.approve, {
				id,
				opinion: {
					title: "Tabs beat spaces",
					messages: [{ messageId: "msg-1", text: "We should …" }],
				},
			})
		).toBeRefusedAs("SuggestionTooFewReplies");
		const row = await rowOf(backend, id);
		expect(row?.status).toBe("pending");
		expect(row?.citedMessages).toHaveLength(3);
	});

	it("refuses a cut that is not in the message and leaves the row pending", async () => {
		const { backend, asBoard, id } = await seedThread();
		await expect(
			asBoard.mutation(api.chatSuggestions.approve, {
				id,
				opinion: {
					title: "Tabs beat spaces",
					messages: [
						{ messageId: "msg-1", text: "Not in the message." },
						{ messageId: "msg-3", text: "Ship it …" },
					],
				},
			})
		).toBeRefusedAs("SuggestionTextChanged");
		expect(await statusOf(backend, id)).toBe("pending");
	});

	it("refuses a slide that no longer fits and leaves the row pending", async () => {
		const long = Array.from(
			{ length: 8 },
			(_, index) => `${"word ".repeat(38)}${index}`
		);
		const { backend, asBoard, id } = await seedThread(
			long.map((text, index) => ({
				messageId: `long-${index}`,
				sentAt: NOW - 1000 + index,
				senderName: "Ada Example",
				speaker: index % 2,
				text,
			}))
		);
		await expect(
			asBoard.mutation(api.chatSuggestions.approve, {
				id,
				opinion: {
					title: "Tabs beat spaces",
					messages: long.map((text, index) => ({
						messageId: `long-${index}`,
						text,
					})),
				},
			})
		).toBeRefusedAs("SuggestionSlideTooLong");
		expect(await statusOf(backend, id)).toBe("pending");
	});

	it("refuses a full TV and leaves the row pending", async () => {
		const { backend, asBoard, id } = await seedThread();
		const slides = Array.from(
			{ length: TV_LIMITS.maxSlides },
			(_, index) => ({
				id: `slide-${index + 1}`,
				type: "image" as const,
				src: `slides/s${index + 1}.png`,
				duration: 15,
				enabled: true,
				title: "Manual",
			})
		);
		await backend.run(async (context) => {
			await context.db.insert("tvConfig", {
				transition: "fade",
				version: 1,
				xml: serializeConfig({ transition: "fade", slides }),
			});
		});
		await expect(
			asBoard.mutation(api.chatSuggestions.approve, {
				id,
				opinion: await keepingAll(backend, id, "Tabs beat spaces"),
			})
		).toBeRefusedAs("SuggestionTvFull");
		expect(await statusOf(backend, id)).toBe("pending");
	});
});

describe("remove takes an opinion's slide off the TV", () => {
	it("removes the slide and its files in the same delete", async () => {
		const { backend, asBoard, id } = await seedThread();
		await asBoard.mutation(api.chatSuggestions.approve, {
			id,
			opinion: await keepingAll(backend, id, "Tabs beat spaces"),
		});
		await backend.action(internal.tvChat.renderChatSlide, {
			suggestionId: id,
		});
		expect(await chatSlidesOf(backend)).toHaveLength(1);
		await asBoard.mutation(api.chatSuggestions.remove, { id });
		expect(await chatSlidesOf(backend)).toEqual([]);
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

// --- The picture and the link: an event takes the row's picture; a congrats
// on the TV keeps its link and picture; a row that lets its picture go drops it.

const LINK_CONGRATS = {
	kind: "congrats" as const,
	sourceKey: "congrats:link",
	confidence: 0.8,
	citedMessages: [
		{
			messageId: "msg-link",
			sentAt: NOW - 1000,
			senderName: "Ada Example",
			text: "We closed our first round, read https://example.com/news.",
		},
	],
	payload: {
		founderName: "Ada Example",
		quote: "We closed our first round",
		ask: "intro to investors",
		milestoneType: "funding",
	},
};

async function storePng(backend: TestConvex<typeof schema>) {
	return backend.run((context) =>
		context.storage.store(new Blob(["png"], { type: "image/png" }))
	);
}

async function giveRowPicture(
	backend: TestConvex<typeof schema>,
	id: Id<"chatSuggestions">,
	pictureId: Id<"_storage"> | undefined
) {
	await backend.run((context) => context.db.patch(id, { pictureId }));
}

async function rowAsStored(
	backend: TestConvex<typeof schema>,
	id: Id<"chatSuggestions">
) {
	return backend.run((context) => context.db.get(id));
}

async function blobStillExists(
	backend: TestConvex<typeof schema>,
	fileId: Id<"_storage">
) {
	return backend.run((context) =>
		context.db.system.get("_storage", fileId).then((file) => file !== null)
	);
}

async function pendingJobs(
	backend: TestConvex<typeof schema>,
	name: string
): Promise<{ name: string; args: unknown[]; state: { kind: string } }[]> {
	return backend.run(async (context) => {
		const jobs = await context.db.system
			.query("_scheduled_functions")
			.collect();
		return jobs.filter(
			(job) => job.name === name && job.state.kind === "pending"
		);
	});
}

describe("approveEvent hands the row's picture to the event", () => {
	it("gives the event the picture, leaves the row without it, and keeps the blob", async () => {
		const { backend, asBoard, byKind } = await seed([
			eventSuggestion("pic"),
		]);
		const id = byKind("event");
		const pictureId = await storePng(backend);
		await giveRowPicture(backend, id, pictureId);
		const eventId = await asBoard.mutation(
			api.chatSuggestions.approveEvent,
			{
				id,
				name: "Demo night",
				...times,
				pictureId,
			}
		);
		const event = await backend.run((context) => context.db.get(eventId));
		expect(event?.pictureId).toBe(pictureId);
		const row = await rowAsStored(backend, id);
		expect(row?.pictureId).toBeUndefined();
		expect(await blobStillExists(backend, pictureId)).toBe(true);
	});
	it("gives the event no picture when the approval names none, and deletes the blob", async () => {
		const { backend, asBoard, byKind } = await seed([
			eventSuggestion("pic"),
		]);
		const id = byKind("event");
		const pictureId = await storePng(backend);
		await giveRowPicture(backend, id, pictureId);
		const eventId = await asBoard.mutation(
			api.chatSuggestions.approveEvent,
			{
				id,
				name: "Demo night",
				...times,
			}
		);
		const event = await backend.run((context) => context.db.get(eventId));
		expect(event?.pictureId).toBeUndefined();
		const row = await rowAsStored(backend, id);
		expect(row?.pictureId).toBeUndefined();
		expect(await blobStillExists(backend, pictureId)).toBe(false);
	});
	it("stores an https link and schedules the event's TV sync when the board shows it", async () => {
		const { backend, asBoard, byKind } = await seed([
			eventSuggestion("link"),
		]);
		const id = byKind("event");
		const eventId = await asBoard.mutation(
			api.chatSuggestions.approveEvent,
			{
				id,
				name: "Demo night",
				...times,
				link: "https://example.com/rsvp",
				showOnTv: true,
			}
		);
		const event = await backend.run((context) => context.db.get(eventId));
		expect(event?.link).toBe("https://example.com/rsvp");
		expect(event?.showOnTv).toBe(true);
		const jobs = await pendingJobs(backend, "tvEvents:syncEventSlide");
		expect(jobs.map((job) => job.args)).toEqual([[{ eventId }]]);
	});
	it("refuses a link that is not https and leaves the suggestion pending", async () => {
		const { backend, asBoard, byKind } = await seed([
			eventSuggestion("badlink"),
		]);
		const id = byKind("event");
		await expect(
			asBoard.mutation(api.chatSuggestions.approveEvent, {
				id,
				name: "Demo night",
				...times,
				link: "ftp://example.com/rsvp",
			})
		).toBeRefusedAs("LinkNotHttp");
		const row = await rowAsStored(backend, id);
		expect(row?.status).toBe("pending");
	});
});

describe("a row that lets its picture go drops the blob", () => {
	it("reject deletes the picture of a pending suggestion", async () => {
		const { backend, asBoard, byKind } = await seed([
			eventSuggestion("rej"),
		]);
		const id = byKind("event");
		const pictureId = await storePng(backend);
		await giveRowPicture(backend, id, pictureId);
		await asBoard.mutation(api.chatSuggestions.reject, { id });
		const row = await rowAsStored(backend, id);
		expect(row?.pictureId).toBeUndefined();
		expect(await blobStillExists(backend, pictureId)).toBe(false);
	});
	it("mark done deletes the picture of a pending change", async () => {
		const { backend, asBoard, byKind } = await seed([
			eventSuggestion("done", "change"),
		]);
		const id = byKind("event");
		const pictureId = await storePng(backend);
		await giveRowPicture(backend, id, pictureId);
		await asBoard.mutation(api.chatSuggestions.markDone, { id });
		expect(await blobStillExists(backend, pictureId)).toBe(false);
	});
});

describe("approve a congrats onto the TV", () => {
	it("stores the link the messages post, the picture, and tvUntil two weeks out, and schedules the sync", async () => {
		const { backend, asBoard, byKind } = await seed([LINK_CONGRATS]);
		const id = byKind("congrats");
		const pictureId = await storePng(backend);
		await giveRowPicture(backend, id, pictureId);
		await asBoard.mutation(api.chatSuggestions.approve, {
			id,
			congrats: {
				founderName: "Ada Example",
				quote: "We closed our first round",
			},
			pictureId,
			showOnTv: true,
		});
		const row = await rowAsStored(backend, id);
		expect(row?.payload).toMatchObject({
			kind: "congrats",
			congrats: { link: "https://example.com/news" },
		});
		expect(row?.pictureId).toBe(pictureId);
		expect(row?.tvUntil).toBe((row?.decidedAt ?? 0) + CONGRATS_TV_MS);
		const jobs = await pendingJobs(backend, "tvChat:syncChatSlide");
		expect(jobs.map((job) => job.args)).toEqual([[{ suggestionId: id }]]);
	});
	it("without showOnTv, puts nothing on the TV and lets the picture go", async () => {
		const { backend, asBoard, byKind } = await seed([LINK_CONGRATS]);
		const id = byKind("congrats");
		const pictureId = await storePng(backend);
		await giveRowPicture(backend, id, pictureId);
		await asBoard.mutation(api.chatSuggestions.approve, {
			id,
			congrats: {
				founderName: "Ada Example",
				quote: "We closed our first round",
			},
		});
		const row = await rowAsStored(backend, id);
		expect(row?.status).toBe("approved");
		expect(row?.tvUntil).toBeUndefined();
		expect(row?.payload).toMatchObject({ kind: "congrats" });
		expect(row?.payload).not.toHaveProperty("congrats.link");
		expect(await blobStillExists(backend, pictureId)).toBe(false);
		expect(await pendingJobs(backend, "tvChat:syncChatSlide")).toEqual([]);
	});
	it("refuses a quote the messages do not hold and leaves the row pending", async () => {
		const { backend, asBoard, byKind } = await seed([LINK_CONGRATS]);
		const id = byKind("congrats");
		await expect(
			asBoard.mutation(api.chatSuggestions.approve, {
				id,
				congrats: {
					founderName: "Ada Example",
					quote: "Not in the messages",
				},
				showOnTv: true,
			})
		).toBeRefusedAs("SuggestionTextChanged");
		const row = await rowAsStored(backend, id);
		expect(row?.status).toBe("pending");
	});
	it("removing it deletes its picture with the row", async () => {
		const { backend, asBoard, byKind } = await seed([LINK_CONGRATS]);
		const id = byKind("congrats");
		const pictureId = await storePng(backend);
		await giveRowPicture(backend, id, pictureId);
		await asBoard.mutation(api.chatSuggestions.approve, {
			id,
			congrats: {
				founderName: "Ada Example",
				quote: "We closed our first round",
			},
			showOnTv: true,
		});
		await asBoard.mutation(api.chatSuggestions.remove, { id });
		expect(await blobStillExists(backend, pictureId)).toBe(false);
	});
});

describe("pictureUrl", () => {
	it("gives a board member the picture's address, and null without one", async () => {
		const { backend, asBoard, asMember, byKind } = await seed([
			eventSuggestion("url"),
		]);
		const id = byKind("event");
		await expect(
			asBoard.query(api.chatSuggestions.pictureUrl, { id })
		).resolves.toBeNull();
		await giveRowPicture(backend, id, await storePng(backend));
		const url = await asBoard.query(api.chatSuggestions.pictureUrl, { id });
		expect(typeof url).toBe("string");
		await expect(
			asMember.query(api.chatSuggestions.pictureUrl, { id })
		).toBeRefusedAs("Forbidden");
	});
});

describe("erasing a person who posted takes their suggestion's picture", () => {
	it("deletes the congrats they founded and the picture with it", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const personId = await backend.run((context) =>
			context.db.insert("people", {
				email: "ada@example.com",
				firstName: "Ada",
				lastName: "Lovelace",
				tier: "member",
				stage: "active",
				stageSince: NOW,
			})
		);
		const pictureId = await storePng(backend);
		const id = await backend.run((context) =>
			context.db.insert("chatSuggestions", {
				sourceKey: "congrats:erased",
				kind: "congrats",
				status: "pending",
				payload: {
					kind: "congrats",
					congrats: {
						founderName: "Ada Lovelace",
						founderId: personId,
						quote: "We closed our first round",
						milestoneType: "funding",
					},
				},
				citedMessages: [
					{
						messageId: "msg-erase",
						sentAt: NOW,
						senderName: "Ada Lovelace",
						text: "We closed our first round",
						senderId: personId,
					},
				],
				confidence: 0.8,
				firstSeenAt: NOW,
				pictureId,
			})
		);
		await backend.mutation(internal.purge.purgeEmail, {
			email: "ada@example.com",
		});
		expect(await rowAsStored(backend, id)).toBeNull();
		expect(await blobStillExists(backend, pictureId)).toBe(false);
	});
});

describe("changeKind, single-message reclassified opinions, and feedback loop", () => {
	it("reclassifies a pending event to opinion, keeps pictureId, skips Undo feedback, and approves with 1 message", async () => {
		const { backend, byKind, asBoard } = await seed([
			eventSuggestion("reclass"),
		]);
		const id = byKind("event");
		const pictureId = await storePng(backend);
		await backend.run((context) => context.db.patch(id, { pictureId }));

		// Reclassify event -> opinion
		await asBoard.mutation(api.chatSuggestions.changeKind, {
			id,
			kind: "opinion",
		});
		const afterSwitch = await asBoard.query(api.chatSuggestions.get, {
			id,
		});
		expect(afterSwitch?.kind).toBe("opinion");
		expect(afterSwitch?.originalKind).toBe("event");
		expect(afterSwitch?.reclassifiedAt).toBeDefined();
		expect(afterSwitch?.pictureId).toBe(pictureId);

		const fb1 = await asBoard.query(api.chatSuggestions.exportFeedback, {});
		expect(fb1).toHaveLength(1);
		expect(fb1[0]).toMatchObject({
			signal: "reclassified",
			originalKind: "event",
			correctedKind: "opinion",
		});

		// Undo back to originalKind does not create a spurious feedback row
		await asBoard.mutation(api.chatSuggestions.changeKind, {
			id,
			kind: "event",
		});
		const fb2 = await asBoard.query(api.chatSuggestions.exportFeedback, {});
		expect(fb2).toHaveLength(1);

		// Reclassify again to opinion and approve with 1 cited message
		await asBoard.mutation(api.chatSuggestions.changeKind, {
			id,
			kind: "opinion",
		});
		const row = await asBoard.query(api.chatSuggestions.get, { id });
		const first = row!.citedMessages[0];
		await asBoard.mutation(api.chatSuggestions.approve, {
			id,
			opinion: {
				title: "Reclassified opinion",
				messages: [{ messageId: first.messageId, text: first.text }],
			},
		});
		const approved = await asBoard.query(api.chatSuggestions.get, { id });
		expect(approved?.status).toBe("approved");
	});

	it("records locationEdited on partner venue approveEvent and rejected on reject (never markDone)", async () => {
		const { backend, byKind, asBoard } = await seed([
			eventSuggestion("loc"),
			eventSuggestion("chg", "change"),
			opinion,
		]);
		const listed = await asBoard.query(api.chatSuggestions.list, {});
		const eventRowId = listed.find(
			(row) => row.sourceKey === "event:loc"
		)!._id;
		const changeRowId = listed.find(
			(row) => row.sourceKey === "event:chg"
		)!._id;
		const opinionId = byKind("opinion");

		await asBoard.mutation(api.chatSuggestions.approveEvent, {
			id: eventRowId,
			name: "Partner Mixer",
			startsAtLocal: "2026-12-03T18:30:00+01:00[Europe/Zurich]",
			endsAtLocal: "2026-12-03T20:30:00+01:00[Europe/Zurich]",
			location: "Impact Hub Zürich",
		});
		await asBoard.mutation(api.chatSuggestions.markDone, {
			id: changeRowId,
		});
		await asBoard.mutation(api.chatSuggestions.reject, {
			id: opinionId,
		});

		const feedback = await asBoard.query(
			api.chatSuggestions.exportFeedback,
			{}
		);
		expect(feedback.map((entry) => entry.signal)).toEqual(
			expect.arrayContaining(["locationEdited", "rejected"])
		);
		expect(feedback).toHaveLength(2);
		expect(
			feedback.find((entry) => entry.signal === "locationEdited")
				?.correctedLocation
		).toBe("Impact Hub Zürich");
		const pulled = await backend.query(internal.chatIngest.readFeedback, {
			since: 0,
		});
		expect(pulled.partnerVenues).toEqual(["Impact Hub Zürich"]);
	});
});
