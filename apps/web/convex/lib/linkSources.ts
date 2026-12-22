import type { Doc } from "../_generated/dataModel";

import { extractUrls } from "./safeUrl.ts";

/** The most distinct URLs one document yields: bounds what a change to one
 *  document reads and writes (refs, verdicts, checks). */
export const MAX_URLS_PER_SOURCE = 100;

/** The links in free text, plus fields that hold one URL, which are kept
 *  exactly as stored: that is the string the app looks up. */
function fromTexts(
	texts: (string | undefined)[],
	wholeUrls: (string | undefined)[] = []
): string[] {
	return [
		...new Set([
			...wholeUrls.filter((url): url is string => !!url),
			...texts.flatMap((text) => extractUrls(text)),
		]),
	].slice(0, MAX_URLS_PER_SOURCE);
}

/** The URLs one document holds, per table whose text people type. */
export const urlsBySource = {
	people: (doc: Doc<"people">) =>
		fromTexts(
			[
				doc.venture?.description,
				doc.venture?.whyJoin,
				doc.venture?.pastBuilt,
				doc.venture?.referral,
				...(doc.board?.noteLog ?? []).map((note) => note.text),
			],
			(doc.venture?.links ?? []).map((link) => link.url)
		),
	events: (doc: Doc<"events">) => fromTexts([doc.description], [doc.link]),
	perks: (doc: Doc<"perks">) => fromTexts([doc.terms], [doc.link]),
	perkRequests: (doc: Doc<"perkRequests">) => fromTexts([doc.note]),
	tasks: (doc: Doc<"tasks">) => fromTexts([doc.description]),
	projects: (doc: Doc<"projects">) => fromTexts([doc.description]),
	itemCategories: (doc: Doc<"itemCategories">) =>
		fromTexts([doc.description]),
	itemTypes: (doc: Doc<"itemTypes">) => fromTexts([doc.description]),
	items: (doc: Doc<"items">) => fromTexts([doc.description]),
	chatSuggestions: (doc: Doc<"chatSuggestions">) =>
		fromTexts(
			[
				doc.payload.kind === "event"
					? doc.payload.event.description
					: undefined,
			],
			[
				doc.payload.kind === "event"
					? doc.payload.event.link
					: undefined,
				doc.payload.kind === "congrats"
					? doc.payload.congrats.link
					: undefined,
			]
		),
} as const;

export type LinkSourceTable = keyof typeof urlsBySource;
export const LINK_SOURCE_TABLES = Object.keys(
	urlsBySource
) as LinkSourceTable[];
