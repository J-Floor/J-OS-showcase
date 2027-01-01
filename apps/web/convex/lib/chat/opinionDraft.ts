import { err, ok, type Result } from "neverthrow";

import type { ChatError } from "../errors/chat.ts";

import { hiddenSpans, slideSize, slideText } from "./opinionSlide.ts";

/** A message the bot cited for an opinion. */
export type DraftSource = {
	messageId: string;
	sentAt: number;
	text: string;
	senderName: string;
	senderId?: string;
	speaker?: number;
	isDoubted?: boolean;
};

/** A message as the review sheet starts it: its cut text and whether it is kept. */
export type DraftMessage = {
	messageId: string;
	text: string;
	isKept: boolean;
};

export const SLIDE_MESSAGE_CHARS = 200;
/** A cut at a sentence needs the sentence to end past this many characters. */
const SENTENCE_CUT_AFTER = 80;
const SENTENCE_ENDS = [". ", "! ", "? "];
const CUT = "…";
const CUT_MARK = `\u00a0${CUT}`;
export const SLIDE_MESSAGES_MIN = 2;
export const SLIDE_MESSAGES_MAX = 8;

/** The start of the hidden span that `at` falls inside, else `at` itself. */
function outsideSpans(spans: [number, number][], at: number): number {
	const inside = spans.filter(([start, end]) => start < at && at < end);
	return Math.min(at, ...inside.map(([start]) => start));
}

/** Cut at the last full sentence that ends past 80 of the first 200 characters, else at a word, then "\u00a0…". Never inside a link, a mention, an email address or a phone number. */
export function cutForSlide(text: string): string {
	if (text.length <= SLIDE_MESSAGE_CHARS) return text;
	const head = text.slice(0, SLIDE_MESSAGE_CHARS);
	const sentenceEnd = Math.max(
		...SENTENCE_ENDS.map((end) => head.lastIndexOf(end))
	);
	const wordEnd = head.lastIndexOf(" ");
	const textEnd = wordEnd > 0 ? wordEnd : SLIDE_MESSAGE_CHARS;
	const end = sentenceEnd > SENTENCE_CUT_AFTER ? sentenceEnd + 1 : textEnd;
	const spans = hiddenSpans(text);
	const before = outsideSpans(spans, end);
	// A text that starts with a long link keeps the link: the slide prints its host.
	const spanEnd = spans.find(([start]) => start === 0)?.[1] ?? end;
	const kept = text.slice(0, before === 0 ? spanEnd : before);
	// Without a space, never between the two halves of an emoji.
	return `${kept.trimEnd().replace(/[\ud800-\udbff]$/, "")}${CUT_MARK}`;
}

const WORD = /[\p{L}\p{N}]/u;

/** True when `at` is inside a word of `text`. */
function splitsWord(text: string, at: number): boolean {
	return WORD.test(text.charAt(at - 1)) && WORD.test(text.charAt(at));
}

/** Where `part` stands in `source` as whole words, from `from` on; -1 when nowhere. */
function indexOfWords(source: string, part: string, from: number): number {
	let index = source.indexOf(part, from);
	while (
		index >= 0 &&
		(splitsWord(source, index) || splitsWord(source, index + part.length))
	)
		index = source.indexOf(part, index + 1);
	return index;
}

/** Whether the character at `at` is a "…" or a space. */
function isCutOrSpace(text: string, at: number): boolean {
	const character = text.charAt(at);
	return character === CUT || character.trim() === "";
}

/** Whether words are left out from inside a link, a mention, an email address or a phone number. A "…" the sender wrote leaves nothing out. */
export function cutsHiddenSpan(
	source: string,
	ranges: [number, number][]
): boolean {
	const spans = hiddenSpans(source);
	const starts = [...ranges.map(([start]) => start), source.length];
	const ends = [0, ...ranges.map(([, end]) => end)];
	// An edge may stand on either side of the sender's own dots.
	function isOutside(...edges: number[]): boolean {
		return edges.some((edge) => outsideSpans(spans, edge) === edge);
	}
	return starts.some((start, index) => {
		let from = ends[index];
		let to = start;
		while (from < to && isCutOrSpace(source, from)) from += 1;
		while (to > from && isCutOrSpace(source, to - 1)) to -= 1;
		return (
			from < to && !(isOutside(ends[index], from) && isOutside(start, to))
		);
	});
}

/**
 * The ranges of `source` that `cut` keeps: its parts between "…", as whole
 * words, each found in order. Null when one is not there, when none is left,
 * when words are left out at an end without a "…", or when a cut falls inside
 * a link, a mention, an email address or a phone number.
 */
export function keptRanges(
	source: string,
	cut: string
): [number, number][] | null {
	const ranges = quotedRanges(source, cut);
	if (ranges === null) return null;
	const [[start]] = ranges;
	const at = Math.max(...ranges.map(([, end]) => end));
	const isStartMarked =
		source.slice(0, start).trim() === "" || cut.trim().startsWith(CUT);
	const isEndMarked =
		source.slice(at).trim() === "" || cut.trim().endsWith(CUT);
	return isStartMarked && isEndMarked && !cutsHiddenSpan(source, ranges)
		? ranges
		: null;
}

/**
 * Where the parts of `quote` (between its "…") stand in `source`, as whole
 * words, each after the one before. Null when a part is not there, or when
 * no words are left. Nothing else: `keptRanges` adds its rules about the ends.
 */
export function quotedRanges(
	source: string,
	quote: string
): [number, number][] | null {
	const ranges: [number, number][] = [];
	let at = 0;
	for (const raw of quote.split(CUT)) {
		const part = raw.trim();
		if (part === "") continue;
		const index = indexOfWords(source, part, at);
		if (index < 0) return null;
		at = index + part.length;
		ranges.push([index, at]);
	}
	return ranges.length === 0 ? null : ranges;
}

/** Whether the slide has any word to show for the text: an emoji or a mention alone leaves none. */
function hasWords(text: string): boolean {
	return WORD.test(slideText(text));
}

/** Doubted messages and those without words start removed. The others are kept in order, as long as they fit on the slide. */
export function opinionDraft(
	cited: readonly DraftSource[],
	title: string
): DraftMessage[] {
	const kept: DraftSource[] = [];
	return cited.map((message) => {
		const text = cutForSlide(message.text);
		const next = [...kept, { ...message, text }];
		const isKept =
			message.isDoubted !== true &&
			hasWords(text) &&
			next.length <= SLIDE_MESSAGES_MAX &&
			slideSize({ title, messages: next }) !== undefined;
		if (isKept) kept.push({ ...message, text });
		return { messageId: message.messageId, text, isKept };
	});
}

export type OpinionChoice = {
	title: string;
	messages: { messageId: string; text: string }[];
};

function collectChosen(
	cited: readonly DraftSource[],
	messages: OpinionChoice["messages"]
): Result<Map<string, string>, ChatError> {
	const chosen = new Map<string, string>();
	for (const picked of messages) {
		const source = cited.find(
			(message) => message.messageId === picked.messageId
		);
		if (
			source === undefined ||
			chosen.has(picked.messageId) ||
			keptRanges(source.text, picked.text) === null
		)
			return err({ type: "SuggestionTextChanged" });
		chosen.set(picked.messageId, picked.text);
	}
	return ok(chosen);
}

/** The kept messages in chat order with the chosen text (one without words is left out), or why the choice is refused. */
export function keptMessages<Message extends DraftSource>(
	cited: readonly Message[],
	choice: OpinionChoice,
	options?: { minMessages?: number | undefined }
): Result<Message[], ChatError> {
	if (!hasWords(choice.title)) return err({ type: "SuggestionTitleMissing" });
	const chosen = collectChosen(cited, choice.messages);
	if (chosen.isErr()) return err(chosen.error);
	const kept = cited.flatMap((message) => {
		const text = chosen.value.get(message.messageId);
		return text === undefined || !hasWords(text)
			? []
			: [{ ...message, text }];
	});
	if (kept.length < (options?.minMessages ?? SLIDE_MESSAGES_MIN)) {
		return err({ type: "SuggestionTooFewReplies" });
	}
	const isTooLong =
		kept.length > SLIDE_MESSAGES_MAX ||
		slideSize({ title: choice.title, messages: kept }) === undefined;
	if (isTooLong) return err({ type: "SuggestionSlideTooLong" });
	return ok(kept);
}
