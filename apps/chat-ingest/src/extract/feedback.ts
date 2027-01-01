import { parseJson } from "@j-os/result";
import { Result } from "neverthrow";

import type { Chat } from "../chat.ts";
import type { FeedbackItem, SuggestionKind } from "../contract.ts";
import { log } from "../log.ts";
import type { Question } from "../models/systemOne.ts";
import type { Parts } from "../parts.ts";
import { describePostError } from "../post.ts";

const FEEDBACK_KEY = "chatFeedback";
const CACHED_ITEMS_MAX = 50;
const CONTEXT_ITEMS_MAX = 6;
const CONTEXT_CHARS_MAX = 1200;
const EXCERPT_SNIPPET_MAX = 120;

export type FeedbackCache = {
	items: FeedbackItem[];
	partnerVenues: string[];
	lastRecordedAt: number;
};

const EMPTY_CACHE: FeedbackCache = {
	items: [],
	partnerVenues: [],
	lastRecordedAt: 0,
};

const FEEDBACK_SIGNALS = new Set<unknown>([
	"reclassified",
	"locationEdited",
	"rejected",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function hasFeedbackFields(value: Record<string, unknown>): boolean {
	return (
		typeof value.originalKind === "string" &&
		typeof value.correctedKind === "string" &&
		typeof value.excerpt === "string" &&
		typeof value.recordedAt === "number"
	);
}

function isFeedbackItem(value: unknown): value is FeedbackItem {
	return (
		isRecord(value) &&
		FEEDBACK_SIGNALS.has(value.signal) &&
		hasFeedbackFields(value)
	);
}

function stringListOf(value: unknown): string[] {
	return Array.isArray(value)
		? value.filter((entry): entry is string => typeof entry === "string")
		: [];
}

function parseFeedbackCache(parsed: unknown): FeedbackCache {
	if (!isRecord(parsed)) return EMPTY_CACHE;
	const items = Array.isArray(parsed.items)
		? parsed.items.filter((item) => isFeedbackItem(item))
		: [];
	const lastRecordedAt =
		typeof parsed.lastRecordedAt === "number" &&
		Number.isFinite(parsed.lastRecordedAt)
			? parsed.lastRecordedAt
			: 0;
	return {
		items,
		partnerVenues: stringListOf(parsed.partnerVenues),
		lastRecordedAt,
	};
}

/** Reads the cached board feedback from `chat.notes` (fail-open on store read errors). */
function loadFeedback(chat: Chat): FeedbackCache {
	const raw = Result.fromThrowable(
		() => chat.notes.get(FEEDBACK_KEY),
		() => null
	)().unwrapOr(null);
	if (raw === null) return EMPTY_CACHE;
	return parseJson(raw)
		.map((parsed) => parseFeedbackCache(parsed))
		.unwrapOr(EMPTY_CACHE);
}

function mergeItems(
	existing: readonly FeedbackItem[],
	incoming: readonly FeedbackItem[]
): FeedbackItem[] {
	const byKey = new Map<string, FeedbackItem>();
	for (const item of [...incoming, ...existing]) {
		const key = `${item.recordedAt}:${item.excerpt}`;
		if (!byKey.has(key)) byKey.set(key, item);
	}
	return [...byKey.values()]
		.sort((left, right) => right.recordedAt - left.recordedAt)
		.slice(0, CACHED_ITEMS_MAX);
}

/**
 * Pulls new board feedback from Convex and updates `chat.notes`.
 * Fail-open: network or HTTP errors log a warning and return the cached feedback.
 */
export async function syncFeedback(parts: Parts): Promise<FeedbackCache> {
	const cached = loadFeedback(parts.chat);
	if (parts.app.feedback === undefined) return cached;
	const fetched = await parts.app.feedback(cached.lastRecordedAt);
	if (fetched.isErr()) {
		log(`feedback pull failed: ${describePostError(fetched.error)}`);
		return cached;
	}
	const items = mergeItems(cached.items, fetched.value.feedback);
	const lastRecordedAt = items.reduce(
		(max, item) => Math.max(max, item.recordedAt),
		cached.lastRecordedAt
	);
	const next: FeedbackCache = {
		items,
		partnerVenues: fetched.value.partnerVenues,
		lastRecordedAt,
	};
	const saved = Result.fromThrowable(
		() => {
			parts.chat.notes.set(FEEDBACK_KEY, JSON.stringify(next));
		},
		() => "write-failed"
	)();
	if (saved.isErr()) log("feedback cache save failed");
	return next;
}

function snippetOf(excerpt: string): string {
	const singleLine = excerpt.replaceAll(/\s+/g, " ").trim();
	return singleLine.length <= EXCERPT_SNIPPET_MAX
		? singleLine
		: `${singleLine.slice(0, EXCERPT_SNIPPET_MAX)}…`;
}

function describeFeedback(item: FeedbackItem): string {
	const text = snippetOf(item.excerpt);
	if (item.signal === "reclassified") {
		return `- Was ${item.originalKind}, board changed to ${item.correctedKind}: "${text}"`;
	}
	if (item.signal === "rejected") {
		return `- Was ${item.originalKind}, board rejected (not a ${item.originalKind}): "${text}"`;
	}
	const place = item.correctedLocation ?? "J floor";
	return `- Event location set to "${place}" (extracted "${item.originalPlace ?? "none"}"): "${text}"`;
}

/**
 * Formats up to 6 recent relevant board corrections for prompt calibration,
 * capped at 1,200 chars. Returns `""` when no relevant items exist so prompts
 * remain byte-for-byte unchanged with zero feedback.
 */
export function formatFeedbackContext(
	items: readonly FeedbackItem[],
	kind: SuggestionKind
): string {
	const relevant = items
		.filter(
			(item) => item.originalKind === kind || item.correctedKind === kind
		)
		.toSorted((left, right) => right.recordedAt - left.recordedAt)
		.slice(0, CONTEXT_ITEMS_MAX);
	if (relevant.length === 0) return "";
	const header = "Recent board corrections to guide classification:";
	const lines: string[] = [header];
	let total = header.length;
	for (const item of relevant) {
		const line = describeFeedback(item);
		if (total + 1 + line.length > CONTEXT_CHARS_MAX) break;
		lines.push(line);
		total += 1 + line.length;
	}
	return lines.length > 1 ? lines.join("\n") : "";
}

/** Appends a non-empty calibration block to one SystemOne question's instructions. */
export function withCalibrationQuestion(
	questions: Record<string, Question>,
	key: string,
	calibration: string
): Record<string, Question> {
	if (calibration === "") return questions;
	const target = questions[key];
	if (target === undefined) return questions;
	return {
		...questions,
		[key]: {
			...target,
			instructions: `${target.instructions}\n\n${calibration}`,
		},
	};
}
