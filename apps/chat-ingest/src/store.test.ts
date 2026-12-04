import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { MessageStore, type StoredMessage } from "./store.ts";

function message(id: string, sentAt: number): StoredMessage {
	return {
		id,
		sentAt,
		senderHash: "hash-a",
		senderName: "Ada Example",
		text: `text ${id}`,
		quotedId: null,
		mentions: [],
	};
}

let store: MessageStore;
afterEach(() => {
	store.close();
});

describe("MessageStore", () => {
	it("stores a message once and lists it as unprocessed in time order", () => {
		store = new MessageStore(":memory:");
		store.add(message("b", 2));
		store.add(message("a", 1));
		store.add(message("a", 1));
		expect(store.unprocessed(10).map((item) => item.id)).toEqual([
			"a",
			"b",
		]);
	});
	it("hides processed messages from unprocessed but keeps them for since()", () => {
		store = new MessageStore(":memory:");
		store.add(message("a", 1));
		store.markProcessed(["a"]);
		expect(store.unprocessed(10)).toEqual([]);
		expect(store.since(0).map((item) => item.id)).toEqual(["a"]);
	});
	it("reads messages by id, in the order asked, skipping unknown ids", () => {
		store = new MessageStore(":memory:");
		store.add(message("a", 1));
		store.add(message("b", 2));
		expect(
			store.byIds(["b", "missing", "a"]).map((item) => item.id)
		).toEqual(["b", "a"]);
	});
	it("purges messages older than a cutoff and reports the count", () => {
		store = new MessageStore(":memory:");
		store.add(message("old", 1));
		store.add(message("new", 100));
		expect(store.purgeOlderThan(50)).toBe(1);
		expect(store.since(0).map((item) => item.id)).toEqual(["new"]);
	});
	it("round-trips mentions and meta values", () => {
		store = new MessageStore(":memory:");
		store.add({
			...message("a", 1),
			mentions: ["member-b@example.com"],
			quotedId: "q1",
		});
		expect(store.since(0)[0]).toMatchObject({
			mentions: ["member-b@example.com"],
			quotedId: "q1",
		});
		store.setMeta("lastMessageAt", "123");
		expect(store.getMeta("lastMessageAt")).toBe("123");
		expect(store.getMeta("missing")).toBeNull();
		store.deleteMeta("lastMessageAt");
		expect(store.getMeta("lastMessageAt")).toBeNull();
	});
	it("overwrites purged chat on disk", () => {
		const path = join(mkdtempSync(join(tmpdir(), "chat-store-")), "db");
		store = new MessageStore(path);
		store.add({ ...message("a", 1), text: "purged-marker-text" });
		store.purgeOlderThan(2);
		store.close();
		expect(readFileSync(path).includes("purged-marker-text")).toBe(false);
		store = new MessageStore(path);
	});
	it("marks a batch processed in one transaction", () => {
		store = new MessageStore(":memory:");
		store.add(message("a", 1));
		store.add(message("b", 2));
		store.markProcessed(["a", "b"]);
		expect(store.unprocessed(10)).toEqual([]);
	});
});
