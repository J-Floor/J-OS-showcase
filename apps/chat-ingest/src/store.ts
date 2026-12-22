import { DatabaseSync } from "node:sqlite";

import { err, Result } from "neverthrow";

import type { StoredMessage } from "./chat.ts";
import { messageOf } from "./errors.ts";
import type { PictureReference } from "./pictureFiles.ts";
import { MS_PER_DAY } from "./pipeline/shared.ts";

const RETENTION_DAYS = 30;
/** How long raw messages are kept. Older history is not stored at all. */
export const RETENTION_MS = RETENTION_DAYS * MS_PER_DAY;

/** The meta keys the listener and the extractor share. */
export const META_KEYS = {
	connected: "connected",
	loggedOut: "loggedOut",
	lastMessageAt: "lastMessageAt",
	disconnectedSince: "disconnectedSince",
} as const;

type Row = {
	id: string;
	chat_id: string | null;
	sent_at: number;
	sender_hash: string;
	sender_name: string;
	phone_key: string | null;
	text: string;
	preview: string | null;
	quoted_id: string | null;
	mentions: string;
	picture: string | null;
};

function fromRow(row: Row): StoredMessage {
	const picture =
		row.picture === null
			? undefined
			: (JSON.parse(row.picture) as PictureReference);
	return {
		...(picture !== undefined && { picture }),
		id: row.id,
		chatId: row.chat_id ?? "",
		sentAt: row.sent_at,
		senderHash: row.sender_hash,
		senderName: row.sender_name,
		phoneKey: row.phone_key,
		text: row.text,
		preview: row.preview,
		quotedId: row.quoted_id,
		mentions: JSON.parse(row.mentions) as string[],
	};
}

/** A write that failed and was rolled back; the message is the database's own. */
export type StoreError = { kind: "write-failed"; message: string };

export function storeError(cause: unknown): StoreError {
	return { kind: "write-failed", message: messageOf(cause) };
}

const ADDED_COLUMNS = ["preview", "phone_key", "picture", "chat_id"];

/** The raw chat, on the bot's server only. Deleted after 30 days by the extractor. */
export class MessageStore {
	private readonly db: DatabaseSync;

	/** `groupId` is the chat the rows of older releases belong to; empty (discovery) fills nothing. */
	constructor(path: string, groupId: string) {
		this.db = new DatabaseSync(path);
		// Deleted chat is overwritten on disk, not just unlinked from the b-tree.
		this.db.exec("pragma secure_delete = on");
		this.db.exec(`
			create table if not exists messages (
				id text primary key, sent_at integer not null, sender_hash text not null, sender_name text not null, phone_key text,
				text text not null, preview text, quoted_id text, mentions text not null, processed integer not null default 0,
				chat_id text
			);
			create index if not exists messages_sent_at on messages (sent_at);
			create table if not exists meta (key text primary key, value text not null);
		`);
		this.addMissingColumns();
		// Rows from before chat_id existed all come from the one group the bot watches.
		if (groupId !== "")
			this.db
				.prepare(
					"update messages set chat_id = ? where chat_id is null"
				)
				.run(groupId);
	}

	/** A database made by an earlier release lacks the columns added since. */
	private addMissingColumns(): void {
		const present = new Set(
			(
				this.db.prepare("pragma table_info(messages)").all() as {
					name: string;
				}[]
			).map(({ name }) => name)
		);
		for (const column of ADDED_COLUMNS)
			if (!present.has(column))
				this.db.exec(`alter table messages add column ${column} text`);
	}

	add(message: StoredMessage): void {
		this.db
			.prepare(
				"insert or ignore into messages (id, chat_id, sent_at, sender_hash, sender_name, phone_key, text, preview, quoted_id, mentions) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
			)
			.run(
				message.id,
				message.chatId,
				message.sentAt,
				message.senderHash,
				message.senderName,
				message.phoneKey,
				message.text,
				message.preview,
				message.quotedId,
				JSON.stringify(message.mentions)
			);
	}

	/** Fills in the name of a sender whose messages came without one, as history can. */
	// dry-ignore -- two writes with their own SQL; a shared query helper would only hide each statement
	nameSender(senderHash: string, name: string): void {
		this.db
			.prepare(
				"update messages set sender_name = ? where sender_hash = ? and sender_name = ''"
			)
			.run(name, senderHash);
	}

	/** Marks every message of a sender with the key of their phone number. */
	// dry-ignore -- two writes with their own SQL; a shared query helper would only hide each statement
	keySender(senderHash: string, phoneKey: string): void {
		this.db
			.prepare(
				"update messages set phone_key = ? where sender_hash = ? and phone_key is null"
			)
			.run(phoneKey, senderHash);
	}

	/** The latest name the chat showed for a sender. */
	// dry-ignore -- two reads with their own SQL and result; a shared query helper would only hide each statement
	nameOfSender(senderHash: string): string | null {
		const row = this.db
			.prepare(
				"select sender_name from messages where sender_hash = ? and sender_name <> '' order by sent_at desc limit 1"
			)
			.get(senderHash) as { sender_name: string } | undefined;
		return row?.sender_name ?? null;
	}

	/** Records the picture kept for a message. */
	setPicture(id: string, picture: PictureReference): void {
		this.db
			.prepare("update messages set picture = ? where id = ?")
			.run(JSON.stringify(picture), id);
	}

	/** The ids of every stored message. */
	ids(): string[] {
		return (
			this.db.prepare("select id from messages").all() as { id: string }[]
		).map((row) => row.id);
	}

	unprocessed(limit: number): StoredMessage[] {
		return (
			this.db
				.prepare(
					"select * from messages where processed = 0 order by sent_at limit ?"
				)
				.all(limit) as Row[]
		).map((row) => fromRow(row));
	}

	// dry-ignore -- two reads with their own SQL and filter; a shared query helper would only hide each statement
	since(sentAt: number): StoredMessage[] {
		return (
			this.db
				.prepare(
					"select * from messages where sent_at >= ? order by sent_at"
				)
				.all(sentAt) as Row[]
		).map((row) => fromRow(row));
	}

	byIds(ids: string[]): StoredMessage[] {
		const statement = this.db.prepare(
			"select * from messages where id = ?"
		);
		return ids.flatMap((id) => {
			const row = statement.get(id) as Row | undefined;
			return row ? [fromRow(row)] : [];
		});
	}

	/** All or nothing: a crash midway leaves every message unprocessed. */
	markProcessed(ids: string[]): Result<void, StoreError> {
		const prepared = Result.fromThrowable(
			() =>
				this.db.prepare(
					"update messages set processed = 1 where id = ?"
				),
			storeError
		)();
		if (prepared.isErr()) return err(prepared.error);
		const statement = prepared.value;
		const began = Result.fromThrowable(() => {
			this.db.exec("begin");
		}, storeError)();
		if (began.isErr()) return err(began.error);
		const written = Result.fromThrowable(() => {
			for (const id of ids) statement.run(id);
			this.db.exec("commit");
		}, storeError)();
		if (written.isErr()) this.db.exec("rollback");
		return written;
	}

	purgeOlderThan(sentAt: number): number {
		return Number(
			this.db
				.prepare("delete from messages where sent_at < ?")
				.run(sentAt).changes
		);
	}

	setMeta(key: string, value: string): void {
		this.db
			.prepare(
				"insert into meta (key, value) values (?, ?) on conflict(key) do update set value = excluded.value"
			)
			.run(key, value);
	}

	deleteMeta(key: string): void {
		this.db.prepare("delete from meta where key = ?").run(key);
	}

	getMeta(key: string): string | null {
		const row = this.db
			.prepare("select value from meta where key = ?")
			.get(key) as { value: string } | undefined;
		return row?.value ?? null;
	}

	close(): void {
		this.db.close();
	}
}
