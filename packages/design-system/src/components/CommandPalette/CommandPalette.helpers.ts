/**
 * Ranking and recents for {@link CommandPalette}. Ported from EmboUI's
 * `CommandPalette.helpers.ts` — the logic is framework-free, so unlike the
 * component (which was built on the React-only `cmdk`) it carries across
 * unchanged.
 */
import { ignore, parseJson } from "@j-os/result";
import uFuzzy from "@leeoniya/ufuzzy";

import { readStored, writeStored } from "../../utils/storage.ts";

const WORD_START_SCORE = 0.9;
const MID_WORD_SCORE = 0.5;
const KEYWORD_SCALE = 0.4;
/** Below a mid-word keyword match (0.5 x 0.4), so any substring outranks a typo. */
const TYPO_SCORE = 0.15;

/** One error per term: a substitution, transposition, deletion or insertion. */
// uFuzzy's IntraMode is a const enum, so it has no runtime value to read.
const typoMatcher = new uFuzzy({
	intraMode: 1 as unknown as uFuzzy.IntraMode.SingleError,
});

/** What the palette ranks: a row's label and the words it can also be found by. */
export type ScoreEntry = {
	label: string;
	keywords?: readonly string[] | undefined;
};

/** Scores one string. Exact beats word-start beats mid-word. */
function scoreOne(value: string, search: string): number {
	// oxlint-disable-next-line eslint/no-restricted-properties -- case-insensitive matching, not UI text
	const lowered = value.toLowerCase();
	const index = lowered.indexOf(search);
	if (index === -1) return 0;
	if (lowered === search) return 1;
	const isAtWordStart = index === 0 || lowered[index - 1] === " ";
	return isAtWordStart ? WORD_START_SCORE : MID_WORD_SCORE;
}

/**
 * The indexes of `haystack` that match every term in `terms`, each term with at
 * most one typo. One uFuzzy pass per term over the whole haystack, so the regex
 * is built once per term rather than once per item.
 */
function indexesMatchingEveryTerm(
	haystack: readonly string[],
	terms: readonly string[]
): Set<number> {
	let surviving: Set<number> | undefined;
	for (const term of terms) {
		const hits = new Set(typoMatcher.filter([...haystack], term) ?? []);
		surviving = surviving
			? new Set([...surviving].filter((index) => hits.has(index)))
			: hits;
		if (surviving.size === 0) break;
	}
	return surviving ?? new Set();
}

/**
 * Scores every entry against `search` in one pass, with the same ranking as
 * scoring each entry alone:
 *
 * - a substring match: exact 1, word start 0.9, mid-word 0.5, and a keyword
 *   substring at `KEYWORD_SCALE` of its score;
 * - otherwise a typo of every term on the label scores `TYPO_SCORE`, and a typo
 *   of every term on one keyword scores `TYPO_SCORE * KEYWORD_SCALE`.
 *
 * Returns one score per entry, in the same order as `entries`.
 */
export function scoreMatches(
	entries: readonly ScoreEntry[],
	search: string
): number[] {
	// oxlint-disable-next-line eslint/no-restricted-properties -- case-insensitive matching, not UI text
	const needle = search.trim().toLowerCase();
	if (!needle) return entries.map(() => 1);

	const substring = entries.map((entry) => {
		const direct = scoreOne(entry.label, needle);
		if (direct > 0) return direct;
		// Scaled below 0.5 — the weakest score a match on the name itself can earn —
		// so even an exact keyword ranks under a mid-word match on a real name.
		const keyword = Math.max(
			0,
			...(entry.keywords ?? []).map((word) => scoreOne(word, needle))
		);
		return keyword * KEYWORD_SCALE;
	});

	const terms = typoMatcher.split(needle);
	if (terms.length === 0) return substring;

	const labelTypos = indexesMatchingEveryTerm(
		entries.map((entry) => entry.label),
		terms
	);
	// A keyword typo must match every term on the same keyword, so the keywords
	// form one flat haystack, each remembering the entry it belongs to.
	const keywordOwner: number[] = [];
	const keywordWords: string[] = [];
	entries.forEach((entry, index) => {
		const words = entry.keywords ?? [];
		for (const word of words) {
			keywordOwner.push(index);
			keywordWords.push(word);
		}
	});
	const keywordTypoOwners = new Set(
		[...indexesMatchingEveryTerm(keywordWords, terms)].map(
			(flat) => keywordOwner[flat] ?? -1
		)
	);

	return entries.map((_, index) => {
		const score = substring[index] ?? 0;
		if (score > 0) return score;
		if (labelTypos.has(index)) return TYPO_SCORE;
		return keywordTypoOwners.has(index) ? TYPO_SCORE * KEYWORD_SCALE : 0;
	});
}

/**
 * Ranking filter for the palette. A loose fuzzy match surfaces junk — EmboUI
 * found "menu" matching "Implementing your own app" — so a substring match
 * ranks first: exact > word-start > mid-word. Only when no substring matches
 * does a one-typo match count, and it scores below every substring.
 *
 * `keywords` are scored too, and always rank below the item's own name: a
 * keyword is a way to be found, not a better name for the thing.
 */
export function scoreMatch(
	value: string,
	search: string,
	keywords?: readonly string[]
): number {
	return scoreMatches([{ label: value, keywords }], search)[0] ?? 0;
}

/** Move-to-front, dedupe, cap. */
export function addRecent(
	list: string[],
	value: string,
	max: number
): string[] {
	return [value, ...list.filter((entry) => entry !== value)].slice(0, max);
}

/** Reads recents from localStorage. Any unusable payload reads as empty. */
export function readRecents(key: string): string[] {
	const raw = readStored("local", key).unwrapOr(null);
	if (raw === null) return [];
	const parsed = parseJson(raw).unwrapOr(null);
	return Array.isArray(parsed)
		? parsed.filter((entry): entry is string => typeof entry === "string")
		: [];
}

/** Persists recents. A full or blocked store is not worth breaking a select
 *  over. */
export function writeRecents(key: string, list: string[]): void {
	ignore(writeStored("local", key, JSON.stringify(list)));
}
