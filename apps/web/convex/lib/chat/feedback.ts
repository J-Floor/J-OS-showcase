import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";

import { CITED_MAX, TEXT_MAX } from "./constants.ts";
import type { SuggestionKind } from "./suggestion.ts";

export const FEEDBACK_PULL_MAX = 100;
export const PARTNER_VENUES_MAX = 50;
export const FEEDBACK_EXPORT_MAX = 500;

export type FeedbackSignal = "reclassified" | "locationEdited" | "rejected";

export type FeedbackRecordInput = {
	signal: FeedbackSignal;
	originalKind: SuggestionKind;
	correctedKind: SuggestionKind | "none";
	originalPlace?: string | undefined;
	correctedLocation?: string | undefined;
	recordedAt?: number | undefined;
};

export type FeedbackItem = {
	signal: FeedbackSignal;
	originalKind: SuggestionKind;
	correctedKind: SuggestionKind | "none";
	originalPlace?: string;
	correctedLocation?: string;
	excerpt: string;
	recordedAt: number;
};

export type FeedbackPullResponse = {
	feedback: FeedbackItem[];
	partnerVenues: string[];
};

const EMAIL_PATTERN = /\b[\w.%+-]+@[\w.-]+\.[a-z]{2,}\b/gi;
const DIGIT_RUN = /[+(]?\d(?:[\s()./'\u2019\u2010-\u2015-]*\d){5,}/g;
const DATE_ONLY = /^(?:\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{2,4})$/;
const PHONE_MIN_DIGITS = 7;

function looksLikePhone(candidate: string): boolean {
	if (DATE_ONLY.test(candidate.trim())) return false;
	const digits = candidate.replaceAll(/\D/g, "");
	return digits.length >= PHONE_MIN_DIGITS;
}

/** Strips phone numbers and email addresses from cited chat text and caps to `TEXT_MAX`. */
export function redactExcerpt(
	messages: readonly Pick<
		Doc<"chatSuggestions">["citedMessages"][number],
		"text"
	>[]
): string {
	const raw = messages.map((message) => message.text).join("\n");
	const withoutEmails = raw.replaceAll(EMAIL_PATTERN, "[redacted]");
	const withoutPhones = withoutEmails.replaceAll(DIGIT_RUN, (match) =>
		looksLikePhone(match) ? "[redacted]" : match
	);
	return withoutPhones.trim().slice(0, TEXT_MAX);
}

/** Parses `?since=<epochMs>`; invalid, missing, or negative values fall back to `0`. */
export function parseSinceParameter(url: URL): number {
	const raw = url.searchParams.get("since");
	if (raw === null || raw.trim() === "") return 0;
	const parsed = Number(raw);
	return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

/** Records a structured feedback entry for a board decision on a chat suggestion. */
export async function recordFeedback(
	context: MutationCtx,
	row: Pick<Doc<"chatSuggestions">, "sourceKey" | "citedMessages">,
	entry: FeedbackRecordInput
): Promise<void> {
	await context.db.insert("chatFeedback", {
		sourceKey: row.sourceKey,
		messageIds: row.citedMessages
			.slice(0, CITED_MAX)
			.map((message) => message.messageId),
		signal: entry.signal,
		originalKind: entry.originalKind,
		correctedKind: entry.correctedKind,
		...(entry.originalPlace !== undefined && {
			originalPlace: entry.originalPlace,
		}),
		...(entry.correctedLocation !== undefined && {
			correctedLocation: entry.correctedLocation,
		}),
		excerpt: redactExcerpt(row.citedMessages),
		recordedAt: entry.recordedAt ?? Date.now(),
	});
}
