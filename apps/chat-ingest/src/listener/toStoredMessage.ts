import { createHash } from "node:crypto";

import { normalizeMessageContent, type proto } from "@whiskeysockets/baileys";

import type { StoredMessage } from "../store.ts";

const SECONDS = 1000;

/** The WhatsApp message fields the bot reads (a subset of Baileys' WAMessage). */
export type RawMessage = {
	key: {
		remoteJid?: string | null;
		id?: string | null;
		participant?: string | null;
		fromMe?: boolean | null;
	};
	/** Where history keeps a group message's sender when the key lacks it. */
	participant?: string | null;
	pushName?: string | null;
	messageTimestamp?: number | { toNumber(): number } | null;
	message?: {
		conversation?: string | null;
		extendedTextMessage?: {
			text?: string | null;
			contextInfo?: {
				stanzaId?: string | null;
				mentionedJid?: string[] | null;
			} | null;
		} | null;
		/** Other message kinds (images, stickers...) are present but never read. */
		imageMessage?: unknown;
		ephemeralMessage?: { message?: RawMessage["message"] } | null;
	} | null;
};

function seconds(value: RawMessage["messageTimestamp"]): number | null {
	if (value === null || value === undefined) return null;
	return typeof value === "number" ? value : value.toNumber();
}

/** People are stored as a salted hash of their chat id, never the id. */
export function hashOf(salt: string, chatId: string): string {
	return createHash("sha256").update(`${salt}:${chatId}`).digest("hex");
}

/** History can keep the sender beside the key instead of in it. */
export function senderOf(raw: RawMessage): string | null {
	return raw.key.participant ?? raw.participant ?? null;
}

/** The message itself, without the wrapper disappearing messages come in. */
function unwrapped(message: RawMessage["message"]): RawMessage["message"] {
	return normalizeMessageContent(message as proto.IMessage | null);
}

function textOf(message: RawMessage["message"]): string | null {
	return message?.conversation ?? message?.extendedTextMessage?.text ?? null;
}

function isWatched(key: RawMessage["key"], groupId: string): boolean {
	return key.remoteJid === groupId && !key.fromMe && !!key.id;
}

function contextOf(
	message: RawMessage["message"],
	salt: string
): Pick<StoredMessage, "quotedId" | "mentions"> {
	const context = message?.extendedTextMessage?.contextInfo;
	return {
		quotedId: context?.stanzaId ?? null,
		mentions: (context?.mentionedJid ?? []).map((jid) => hashOf(salt, jid)),
	};
}

export function toStoredMessage(
	raw: RawMessage,
	groupId: string,
	salt: string
): StoredMessage | null {
	const { key } = raw;
	const message = unwrapped(raw.message);
	const text = textOf(message);
	const sentAt = seconds(raw.messageTimestamp);
	const sender = senderOf(raw);
	if (!isWatched(key, groupId) || !sender || !text || sentAt === null)
		return null;
	return {
		id: key.id ?? "",
		sentAt: sentAt * SECONDS,
		senderHash: hashOf(salt, sender),
		senderName: raw.pushName ?? "",
		text,
		...contextOf(message, salt),
	};
}
