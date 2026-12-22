/**
 * Mirrors `chatSuggestionInput` and `chatHeartbeat` in
 * apps/web/convex/lib/chat/suggestion.ts, field for field, and the caps below
 * mirror apps/web/convex/lib/chat/constants.ts (DESCRIPTION_MAX: lib/validate.ts).
 * Change both together. Convex skips a suggestion over a cap.
 */

export const CHAT_PATHS = {
	suggestions: "/chat/suggestions",
	heartbeat: "/chat/heartbeat",
} as const;
/** Suggestions per POST. */
export const BATCH_MAX = 200;
/** Cited messages per suggestion. */
export const CITED_MAX = 40;
/** A cited message's text. */
export const TEXT_MAX = 4000;
/** Names, places, dates, times, sender names, milestone types and titles. */
export const NAME_FIELD_MAX = 200;
export const SOURCE_KEY_MAX = 2000;
/** A congrats quote or ask: the app refuses to approve a longer one. */
export const DESCRIPTION_MAX = 1000;

export const EVENT_KINDS = ["new", "change", "cancel"] as const;

export type CitedMessage = {
	messageId: string;
	sentAt: number;
	senderName: string;
	text: string;
	/** Stands for the sender's phone number: see `phoneKey`. */
	senderKey?: string;
	/** Opinions only: the sender's index among the thread's senders, by first appearance. */
	speaker?: number;
	/** Opinions only, and only ever true: the bot doubts the reply, so the board's review starts with it removed. */
	isDoubted?: boolean;
};

export type EventPayload = {
	name: string;
	date?: string;
	startTime?: string;
	endTime?: string;
	place?: string;
	eventKind: (typeof EVENT_KINDS)[number];
	dateAgreed: boolean;
	timeGuessed: boolean;
	atJfloorScore: number;
};

type CongratsPayload = {
	founderName: string;
	quote: string;
	ask?: string;
	milestoneType: string;
};

type OpinionPayload = { title: string };

type Base = {
	sourceKey: string;
	confidence: number;
	citedMessages: CitedMessage[];
};

export type ChatSuggestion =
	| (Base & { kind: "event"; payload: EventPayload })
	| (Base & { kind: "congrats"; payload: CongratsPayload })
	| (Base & { kind: "opinion"; payload: OpinionPayload });

export type ChatHeartbeat = {
	connected: boolean;
	loggedOut: boolean;
	lastMessageAt?: number;
	lastRunAt?: number;
	counts: { event: number; congrats: number; opinion: number };
};
