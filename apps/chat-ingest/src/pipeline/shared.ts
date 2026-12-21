import type { CitedMessage } from "../contract.ts";
import type { createOllamaChat } from "../models/ollamaChat.ts";
import type { createSidecar } from "../models/sidecar.ts";
import type { createSystemOne } from "../models/systemOne.ts";
import type { StoredMessage } from "../store.ts";

export type SystemOne = ReturnType<typeof createSystemOne>;
export type Chat = ReturnType<typeof createOllamaChat>;
export type Sidecar = ReturnType<typeof createSidecar>;

export const MS_PER_DAY = 86_400_000;

const zurichFormat = new Intl.DateTimeFormat("sv-SE", {
	timeZone: "Europe/Zurich",
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
	hour: "2-digit",
	minute: "2-digit",
	second: "2-digit",
	hourCycle: "h23",
});

/** `YYYY-MM-DDTHH:MM:SS` in Europe/Zurich. */
export function zurichDateTime(sentAt: number): string {
	return zurichFormat.format(new Date(sentAt)).replace(" ", "T");
}

/** The text with its link preview: enough to recognise an event, never to quote a person. */
export function textWithPreview(message: StoredMessage): string {
	return [message.text, message.preview]
		.filter((part) => part !== null)
		.join("\n");
}

export function messageState(message: StoredMessage): string {
	return `${textWithPreview(message)}\nPosted: ${zurichDateTime(message.sentAt)}`;
}

export function citedMessage(message: StoredMessage): CitedMessage {
	return {
		messageId: message.id,
		sentAt: message.sentAt,
		senderName: message.senderName,
		text: message.text,
		...(message.phoneKey !== null && { senderKey: message.phoneKey }),
	};
}

/** The first `count` code points of `text`, so an emoji is never split. */
export function firstCodePoints(text: string, count: number): string {
	return Array.from(text).slice(0, count).join("");
}

/** Chat models may return any JSON value, so read fields only from a real object. */
export function stringField(value: unknown, key: string): string | null {
	if (typeof value !== "object" || value === null) return null;
	const field = (value as Record<string, unknown>)[key];
	return typeof field === "string" ? field : null;
}
