import { describe, expect, it } from "vitest";

import type { StoredMessage } from "../chat.ts";

import { buildThreads, prefilterThreads } from "./threads.ts";

const MS_PER_MINUTE = 60_000;
const BASE = Date.UTC(2026, 10, 27, 8, 0, 0);

function message(
	id: string,
	minutes: number,
	sender: string,
	extra: Partial<StoredMessage> = {}
): StoredMessage {
	return {
		id,
		sentAt: BASE + minutes * MS_PER_MINUTE,
		chatId: "chat-1",
		senderHash: sender,
		senderName: `Name ${sender}`,
		text: `text ${id}`,
		phoneKey: null,
		preview: null,
		quotedId: null,
		mentions: [],
		...extra,
	};
}

function ids(threads: StoredMessage[][]): string[][] {
	return threads.map((thread) => thread.map((message) => message.id));
}

describe("buildThreads", () => {
	it("never joins two chats: a reply in one chat does not join a thread of another", () => {
		const threads = buildThreads([
			message("msg-1", 0, "hash-a", { chatId: "chat-1" }),
			message("msg-2", 1, "hash-b", { chatId: "chat-2" }),
			message("msg-3", 2, "hash-c", {
				chatId: "chat-2",
				quotedId: "msg-1",
			}),
		]);
		expect(ids(threads)).toEqual([["msg-1"], ["msg-2", "msg-3"]]);
	});
	it("joins a quote to its thread across an overnight gap", () => {
		const threads = buildThreads([
			message("msg-1", 0, "hash-a"),
			message("msg-2", 5, "hash-b"),
			message("msg-3", 600, "hash-c", { quotedId: "msg-1" }),
		]);
		expect(ids(threads)).toEqual([["msg-1", "msg-2", "msg-3"]]);
	});

	it("joins a mention of a thread member within 18 hours", () => {
		const threads = buildThreads([
			message("msg-1", 0, "hash-a"),
			message("msg-2", 5, "hash-b"),
			message("msg-3", 600, "hash-c", { mentions: ["hash-a"] }),
		]);
		expect(ids(threads)).toEqual([["msg-1", "msg-2", "msg-3"]]);
	});

	it("does not join a mention after the 18 hour window", () => {
		const threads = buildThreads([
			message("msg-1", 0, "hash-a"),
			message("msg-2", 19 * 60, "hash-c", { mentions: ["hash-a"] }),
		]);
		expect(ids(threads)).toEqual([["msg-1"], ["msg-2"]]);
	});

	it("starts a new thread after a gap over 45 minutes without links", () => {
		const threads = buildThreads([
			message("msg-1", 0, "hash-a"),
			message("msg-2", 30, "hash-b"),
			message("msg-3", 100, "hash-c"),
		]);
		expect(ids(threads)).toEqual([["msg-1", "msg-2"], ["msg-3"]]);
	});

	it("sorts the input by time", () => {
		const threads = buildThreads([
			message("msg-2", 5, "hash-b"),
			message("msg-1", 0, "hash-a"),
		]);
		expect(ids(threads)).toEqual([["msg-1", "msg-2"]]);
	});
});

describe("prefilterThreads", () => {
	const link = "https://example.com/page";

	it("keeps 4 messages from 3 senders", () => {
		const thread = [
			message("msg-1", 0, "hash-a"),
			message("msg-2", 1, "hash-b"),
			message("msg-3", 2, "hash-c"),
			message("msg-4", 3, "hash-a"),
		];
		expect(prefilterThreads([thread])).toEqual([thread]);
	});

	it("drops a thread with only 2 senders", () => {
		const thread = [
			message("msg-1", 0, "hash-a"),
			message("msg-2", 1, "hash-b"),
			message("msg-3", 2, "hash-a"),
			message("msg-4", 3, "hash-b"),
		];
		expect(prefilterThreads([thread])).toEqual([]);
	});

	it("drops a thread where 3 of 4 messages are only a URL", () => {
		const thread = [
			message("msg-1", 0, "hash-a", { text: link }),
			message("msg-2", 1, "hash-b", { text: link }),
			message("msg-3", 2, "hash-c", { text: link }),
			message("msg-4", 3, "hash-a"),
		];
		expect(prefilterThreads([thread])).toEqual([]);
	});

	it("drops a thread with fewer than 3 replies", () => {
		const thread = [
			message("msg-1", 0, "hash-a"),
			message("msg-2", 1, "hash-b"),
			message("msg-3", 2, "hash-c"),
		];
		expect(prefilterThreads([thread])).toEqual([]);
	});
});
