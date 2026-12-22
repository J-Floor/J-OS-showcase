import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { StoredMessage } from "./chat.ts";
import { MessageStore } from "./store.ts";

function message(id: string, sentAt: number): StoredMessage {
	return {
		id,
		sentAt,
		chatId: "chat-1",
		senderHash: "hash-a",
		senderName: "Ada Example",
		text: `text ${id}`,
		phoneKey: null,
		preview: null,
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
		store = new MessageStore(":memory:", "");
		store.add(message("b", 2));
		store.add(message("a", 1));
		store.add(message("a", 1));
		expect(store.unprocessed(10).map((item) => item.id)).toEqual([
			"a",
			"b",
		]);
	});
	it("opens a database an earlier release made, and keeps its messages", () => {
		const path = join(mkdtempSync(join(tmpdir(), "store-")), "old.db");
		const old = new DatabaseSync(path);
		old.exec(
			"create table messages (id text primary key, sent_at integer not null, sender_hash text not null, sender_name text not null, text text not null, quoted_id text, mentions text not null, processed integer not null default 0)"
		);
		old.exec(
			"insert into messages values ('old', 1, 'hash-a', 'Ada', 'hi', null, '[]', 0)"
		);
		old.close();
		store = new MessageStore(path, "");
		store.add({ ...message("new", 2), phoneKey: "key" });
		expect(
			store.unprocessed(10).map(({ id, phoneKey }) => [id, phoneKey])
		).toEqual([
			["old", null],
			["new", "key"],
		]);
	});
	it("hides processed messages from unprocessed but keeps them for since()", () => {
		store = new MessageStore(":memory:", "");
		store.add(message("a", 1));
		store.markProcessed(["a"]);
		expect(store.unprocessed(10)).toEqual([]);
		expect(store.since(0).map((item) => item.id)).toEqual(["a"]);
	});
	it("reads messages by id, in the order asked, skipping unknown ids", () => {
		store = new MessageStore(":memory:", "");
		store.add(message("a", 1));
		store.add(message("b", 2));
		expect(
			store.byIds(["b", "missing", "a"]).map((item) => item.id)
		).toEqual(["b", "a"]);
	});
	it("purges messages older than a cutoff and reports the count", () => {
		store = new MessageStore(":memory:", "");
		store.add(message("old", 1));
		store.add(message("new", 100));
		expect(store.purgeOlderThan(50)).toBe(1);
		expect(store.since(0).map((item) => item.id)).toEqual(["new"]);
	});
	it("round-trips mentions and meta values", () => {
		store = new MessageStore(":memory:", "");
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
		const path = join(
			mkdtempSync(join(tmpdir(), "chat-store-")),
			"database"
		);
		store = new MessageStore(path, "");
		store.add({ ...message("a", 1), text: "purged-marker-text" });
		store.purgeOlderThan(2);
		store.close();
		expect(readFileSync(path, "utf8")).not.toContain("purged-marker-text");
		store = new MessageStore(path, "");
	});
	it("marks a batch processed in one transaction", () => {
		store = new MessageStore(":memory:", "");
		store.add(message("a", 1));
		store.add(message("b", 2));
		expect(store.markProcessed(["a", "b"]).isOk()).toBe(true);
		expect(store.unprocessed(10)).toEqual([]);
	});
	it("leaves no transaction open when preparing the statement throws", () => {
		store = new MessageStore(":memory:", "");
		store.add(message("a", 1));
		const { db } = store as unknown as { db: DatabaseSync };
		vi.spyOn(db, "prepare").mockImplementationOnce(() => {
			throw new Error("database is locked");
		});
		expect(store.markProcessed(["a"])._unsafeUnwrapErr()).toEqual({
			kind: "write-failed",
			message: "database is locked",
		});
		expect(store.markProcessed(["a"]).isOk()).toBe(true);
		expect(store.unprocessed(10)).toEqual([]);
	});
	it("rolls the whole batch back and reports write-failed when a write throws", () => {
		store = new MessageStore(":memory:", "");
		store.add(message("a", 1));
		store.add(message("b", 2));
		const result = store.markProcessed([
			"a",
			Symbol("bad") as unknown as string,
		]);
		expect(result._unsafeUnwrapErr().kind).toBe("write-failed");
		expect(store.unprocessed(10).map((item) => item.id)).toEqual([
			"a",
			"b",
		]);
		expect(store.markProcessed(["a"]).isOk()).toBe(true);
	});
	it("keeps a picture reference on its message and lists the stored ids", () => {
		store = new MessageStore(":memory:", "");
		store.add(message("p1", 1));
		store.add(message("p2", 2));
		store.setPicture("p1", { file: "f1", type: "image/png" });
		expect(store.byIds(["p1", "p2"]).map((item) => item.picture)).toEqual([
			{ file: "f1", type: "image/png" },
			undefined,
		]);
		expect(store.ids().sort()).toEqual(["p1", "p2"]);
	});
	it("adds the picture column to a database an earlier release made", () => {
		const path = join(mkdtempSync(join(tmpdir(), "store-")), "old.db");
		const old = new DatabaseSync(path);
		old.exec(
			"create table messages (id text primary key, sent_at integer not null, sender_hash text not null, sender_name text not null, text text not null, quoted_id text, mentions text not null, processed integer not null default 0); create table meta (key text primary key, value text not null);"
		);
		old.close();
		store = new MessageStore(path, "");
		store.add(message("p1", 1));
		store.setPicture("p1", { file: "f1", type: "image/gif" });
		expect(store.byIds(["p1"])[0]?.picture).toEqual({
			file: "f1",
			type: "image/gif",
		});
	});
});

function oldDatabase(): string {
	const path = join(mkdtempSync(join(tmpdir(), "old-store-")), "messages.db");
	const database = new DatabaseSync(path);
	database.exec(`
		create table messages (
			id text primary key, sent_at integer not null, sender_hash text not null, sender_name text not null,
			text text not null, quoted_id text, mentions text not null, processed integer not null default 0
		);
		insert into messages (id, sent_at, sender_hash, sender_name, text, mentions) values ('old-1', 1, 'h', 'n', 'hi', '[]');
	`);
	database.close();
	return path;
}

describe("chat_id of rows from an earlier release", () => {
	beforeEach(() => {
		store = new MessageStore(":memory:", "");
	});

	it("are filled with the configured group when the database is opened", () => {
		const old = new MessageStore(oldDatabase(), "group-1");
		expect(old.since(0)[0]?.chatId).toBe("group-1");
		old.close();
	});

	it("are not filled with an empty group (discovery mode)", () => {
		const old = new MessageStore(oldDatabase(), "");
		expect(old.since(0)[0]?.chatId).toBe("");
		old.close();
	});
});
