import { describe, expect, it } from "vitest";

import {
	firstCodePoints,
	messageState,
	stringField,
	zurichDateTime,
} from "./shared.ts";

describe("firstCodePoints", () => {
	it("keeps the first code points without splitting an emoji", () => {
		expect(firstCodePoints("a🎉b", 2)).toBe("a🎉");
		expect(firstCodePoints("ab", 5)).toBe("ab");
	});
});

describe("zurichDateTime", () => {
	it("formats winter time as UTC+1", () => {
		expect(zurichDateTime(Date.UTC(2026, 10, 27, 8, 5, 9))).toBe(
			"2026-11-27T09:05:09"
		);
	});

	it("formats summer time as UTC+2 and rolls the day", () => {
		expect(zurichDateTime(Date.UTC(2026, 6, 1, 22, 30, 0))).toBe(
			"2026-07-02T00:30:00"
		);
	});
});

describe("messageState", () => {
	it("holds the text and the Zurich post time", () => {
		const state = messageState({
			id: "msg-1",
			sentAt: Date.UTC(2026, 10, 27, 8, 5, 9),
			chatId: "chat-1",
			senderHash: "hash-a",
			senderName: "Ada",
			text: "Hello",
			phoneKey: null,
			preview: null,
			quotedId: null,
			mentions: [],
		});
		expect(state).toBe("Hello\nPosted: 2026-11-27T09:05:09");
	});
});

describe("stringField", () => {
	it("reads a string field and ignores everything else", () => {
		expect(stringField({ a: "x" }, "a")).toBe("x");
		expect(stringField({ a: 1 }, "a")).toBeNull();
		expect(stringField(null, "a")).toBeNull();
		expect(stringField("text", "a")).toBeNull();
		expect(stringField(7, "a")).toBeNull();
	});
});
