import type { Result } from "neverthrow";

import type { PictureReference } from "./pictureFiles.ts";
import type { StoreError } from "./store.ts";

/** A message the bot keeps: what the chat says about it, and the picture kept for it, if any. */
export type StoredMessage = {
	id: string;
	/** The chat it was sent in: a discussion never mixes chats. */
	chatId: string;
	sentAt: number;
	senderHash: string;
	senderName: string;
	/** Stands for the sender's phone number, once the bot knows it. */
	phoneKey: string | null;
	/** What the person wrote: the only words a suggestion may quote as theirs. */
	text: string;
	/** What the link preview shows: someone else's words, read only to find events. */
	preview: string | null;
	quotedId: string | null;
	mentions: string[];
	/** A kept picture of a captioned image; absent when there is none. */
	picture?: PictureReference;
};

/** A kept picture's bytes and their type. */
export type Picture = { bytes: Uint8Array; contentType: string };

/** What the bot knows about the chat's connection, for the heartbeat. */
export type Connection = {
	connected: boolean;
	loggedOut: boolean;
	lastMessageAt?: number;
};

/** What a chat gives the bot, in the bot's own words. Only the WhatsApp part makes one. */
export type Chat = {
	/** Messages not read by an extraction yet, oldest first. */
	unread: (limit: number) => StoredMessage[];
	/** Messages sent at or after `sentAt`, oldest first. */
	since: (sentAt: number) => StoredMessage[];
	/** The stored messages with these ids; an unknown id is skipped. */
	byIds: (ids: string[]) => StoredMessage[];
	/** The picture kept for a message, or null when it has none that can be read. */
	pictureOf: (message: StoredMessage) => Promise<Picture | null>;
	/** The name a person in the chat is known by, given the digits of a mention. */
	nameOfMention: (digits: string) => string | null;
	/** Marks messages as read: all or nothing. */
	markRead: (ids: string[]) => Result<void, StoreError>;
	/** Deletes messages (and their pictures) older than the retention. */
	forget: (now: number) => Result<void, StoreError>;
	connection: (now: number) => Connection;
	/** Small values the extraction keeps between nights. */
	notes: {
		get: (key: string) => string | null;
		set: (key: string, value: string) => void;
	};
	close: () => void;
};
