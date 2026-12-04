import { createHash } from "node:crypto";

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
	} | null;
};

function seconds(value: RawMessage["messageTimestamp"]): number | null {
	if (value === null || value === undefined) return null;
	return typeof value === "number" ? value : value.toNumber();
}

function hashOf(salt: string, chatId: string): string {
	return createHash("sha256").update(`${salt}:${chatId}`).digest("hex");
}

function textOf(message: RawMessage["message"]): string | null {
	return message?.conversation ?? message?.extendedTextMessage?.text ?? null;
}

function isWatched(key: RawMessage["key"], groupId: string): boolean {
	return (
		key.remoteJid === groupId &&
		!key.fromMe &&
		!!key.id &&
		!!key.participant
	);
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
	const text = textOf(raw.message);
	const sentAt = seconds(raw.messageTimestamp);
	if (!isWatched(key, groupId) || !text || sentAt === null) return null;
	return {
		id: key.id ?? "",
		sentAt: sentAt * SECONDS,
		senderHash: hashOf(salt, key.participant ?? ""),
		senderName: raw.pushName ?? "",
		text,
		...contextOf(raw.message, salt),
	};
}
