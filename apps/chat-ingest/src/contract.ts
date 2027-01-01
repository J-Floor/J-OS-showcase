/**
 * Mirrors `chatSuggestionInput` and `chatHeartbeat` in
 * apps/web/convex/lib/chat/suggestion.ts, field for field, and the caps below
 * mirror apps/web/convex/lib/chat/constants.ts (DESCRIPTION_MAX: lib/validate.ts).
 * Change both together. Convex skips a suggestion over a cap.
 */

export const CHAT_PATHS = {
	suggestions: "/chat/suggestions",
	heartbeat: "/chat/heartbeat",
	picture: "/chat/picture",
	feedback: "/chat/feedback",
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

/** The picture types the app accepts for a suggestion. */
export const PICTURE_TYPES = [
	"image/jpeg",
	"image/png",
	"image/webp",
	"image/gif",
] as const;
const BYTES_PER_MIB = 1_048_576;
const PICTURE_MAX_MIB = 8;
/** A picture's bytes: the app refuses a larger one. */
/** 8 MiB, in bytes. */
export const PICTURE_MAX_BYTES = PICTURE_MAX_MIB * BYTES_PER_MIB;
/** A Luma link's canonical URL, as the suggestion's link. */
export const LINK_MAX = 2000;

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
	/** The last day of the event, only when it is not on `date` nor the night after. */
	endDate?: string;
	/** Luma events only: the page's description, at most DESCRIPTION_MAX. */
	description?: string;
	/** Luma events only: the canonical page, without query. */
	link?: string;
	/** The name of the site the event was found on, such as "Luma"; absent for an event the models found. */
	foundOn?: string;
	/** Only ever true: the page hides the place and no message or page says J floor, so the app asks for a "Check place". */
	placeUnknown?: true;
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
	/** Whether the night ran to the end: a quiet night is `done` too. */
	outcome: "done" | "failed";
};

type FeedbackSignal = "reclassified" | "locationEdited" | "rejected";
export type SuggestionKind = "event" | "congrats" | "opinion";

export type FeedbackItem = {
	signal: FeedbackSignal;
	originalKind: SuggestionKind;
	correctedKind: SuggestionKind | "none";
	originalPlace?: string;
	correctedLocation?: string;
	excerpt: string;
	recordedAt: number;
};

export type FeedbackResponse = {
	feedback: FeedbackItem[];
	partnerVenues: string[];
};
