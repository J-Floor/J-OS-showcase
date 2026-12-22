import { normalizeMessageContent, type proto } from "@whiskeysockets/baileys";

import type { StoredMessage } from "../chat.ts";
import { hashOf } from "../hashOf.ts";

const SECONDS = 1000;

type Quoting = {
	contextInfo?: {
		stanzaId?: string | null;
		mentionedJid?: string[] | null;
	} | null;
};

/** A text, with the title and summary WhatsApp shows for the link in it. */
type LinkedText = {
	text?: string | null;
	title?: string | null;
	description?: string | null;
} & Quoting;

/** A picture, video or file: only its caption is read. */
type Captioned = { caption?: string | null } & Quoting;

/** A picture message: its caption, and the type WhatsApp gives the image. */
type Picture = Captioned & {
	mimetype?: string | null;
	viewOnce?: boolean | null;
};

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
		extendedTextMessage?: LinkedText | null;
		imageMessage?: Picture | null;
		videoMessage?: Captioned | null;
		documentMessage?: Captioned | null;
		ephemeralMessage?: { message?: RawMessage["message"] } | null;
		viewOnceMessage?: { message?: RawMessage["message"] } | null;
		viewOnceMessageV2?: { message?: RawMessage["message"] } | null;
		viewOnceMessageV2Extension?: { message?: RawMessage["message"] } | null;
	} | null;
};

function seconds(value: RawMessage["messageTimestamp"]): number | null {
	if (value === null || value === undefined) return null;
	return typeof value === "number" ? value : value.toNumber();
}

/** History can keep the sender beside the key instead of in it. */
export function senderOf(raw: RawMessage): string | null {
	return raw.key.participant ?? raw.participant ?? null;
}

/** The message itself, without the wrapper disappearing messages come in. */
function unwrapped(message: RawMessage["message"]): RawMessage["message"] {
	return normalizeMessageContent(message as proto.IMessage | null);
}

function captionedOf(
	message: RawMessage["message"]
): Captioned | null | undefined {
	return (
		message?.imageMessage ??
		message?.videoMessage ??
		message?.documentMessage
	);
}

/** What the link preview adds to the text: a bare event link says nothing by itself. */
function previewOf(message: RawMessage["message"]): string | null {
	const linked = message?.extendedTextMessage;
	const added = [linked?.title, linked?.description].filter(
		(line) => !!line && !linked?.text?.includes(line)
	);
	return added.length > 0 ? added.join("\n") : null;
}

function textOf(message: RawMessage["message"]): string | null {
	return (
		message?.conversation ??
		message?.extendedTextMessage?.text ??
		captionedOf(message)?.caption ??
		null
	);
}

/** A view-once message: WhatsApp's wrappers around it, or the image's own flag. */
function isWrappedViewOnce(message: RawMessage["message"]): boolean {
	return [
		message?.viewOnceMessage,
		message?.viewOnceMessageV2,
		message?.viewOnceMessageV2Extension,
	].some((wrapper) => wrapper !== null && wrapper !== undefined);
}

function isViewOnce(message: RawMessage["message"]): boolean {
	if (isWrappedViewOnce(message)) return true;
	if (message?.ephemeralMessage)
		return isViewOnce(message.ephemeralMessage.message);
	return unwrapped(message)?.imageMessage?.viewOnce === true;
}

/** The image of a captioned picture: the only picture the bot keeps, never a view-once one. */
export function pictureOf(raw: RawMessage): Picture | null {
	if (isViewOnce(raw.message)) return null;
	const image = unwrapped(raw.message)?.imageMessage;
	return image?.caption ? image : null;
}

function isWatched(key: RawMessage["key"], groupId: string): boolean {
	return key.remoteJid === groupId && !key.fromMe && !!key.id;
}

function contextOf(
	message: RawMessage["message"],
	salt: string
): Pick<StoredMessage, "quotedId" | "mentions"> {
	const context = (message?.extendedTextMessage ?? captionedOf(message))
		?.contextInfo;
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
		chatId: groupId,
		sentAt: sentAt * SECONDS,
		senderHash: hashOf(salt, sender),
		senderName: raw.pushName ?? "",
		phoneKey: null,
		text,
		preview: previewOf(message),
		...contextOf(message, salt),
	};
}
