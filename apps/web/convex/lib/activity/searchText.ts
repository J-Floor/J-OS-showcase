import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { jobLabel } from "../jobNames.ts";
import { displayName } from "../names.ts";
import { readOnce } from "../readOnce.ts";

import type { ActivityDetails } from "./details.ts";
import type { ActivityKind } from "./kinds.ts";
import {
	EMAIL_LABEL,
	FIELD_LABEL,
	OUTCOME_PHRASE,
	STEP_LABEL,
} from "./labels.ts";

/** The words a board member would type to find each kind of row: what the row
 *  says on the Log page, in plain English. Typed over every kind, so a new kind
 *  fails to compile until it has words. */
export const KIND_WORDS: Record<ActivityKind, string> = {
	// people
	"person.transition": "moved stage changed state",
	"person.field_edit": "edited changed field",
	"person.board_task": "board task done completed",
	"person.step": "completed step",
	"person.email": "email sent",
	"person.merge": "merged duplicate record",
	"person.wifi_open": "opened wifi wi-fi",
	"person.note_added": "added note",
	"person.host_set": "set host",
	"application.submitted": "submitted application",
	"application.confirmed": "confirmed application",
	"application.scored": "scored application",
	"agreement.signed": "signed agreement",
	"visitor.registered": "registered visitor",
	"visitor.confirmed": "confirmed visitor",
	// door
	"door.unlock": "door unlock unlocked",
	"door.lock": "door lock locked",
	"door.grant": "door grant granted access",
	"door.revoke": "door revoke revoked access",
	"door.override": "door override",
	// perks
	"perk.created": "perk created added",
	"perk.updated": "perk edited updated",
	"perk.deleted": "perk deleted removed",
	"perkRequest.requested": "perk request requested",
	"perkRequest.status": "perk request status",
	// events
	"event.created": "event created added",
	"event.updated": "event edited updated",
	"event.deleted": "event deleted removed",
	"event.checked_in": "event checked in",
	// inventory
	"inventory.category_created": "inventory category created added",
	"inventory.category_updated": "inventory category edited updated",
	"inventory.category_removed": "inventory category removed",
	"inventory.item_type_created": "inventory item type created added",
	"inventory.item_type_updated": "inventory item type edited updated",
	"inventory.item_type_removed": "inventory item type removed",
	"inventory.item_created": "inventory item created added",
	"inventory.item_updated": "inventory item edited updated",
	"inventory.item_removed": "inventory item removed",
	// tasks
	"project.created": "project created added",
	"project.updated": "project edited updated",
	"project.removed": "project removed",
	"task.created": "task created added",
	"task.updated": "task edited updated",
	"task.removed": "task removed",
	// tv
	"tv.slide_created": "tv slide created added",
	"tv.slide_updated": "tv slide edited updated",
	"tv.slide_moved": "tv slide moved",
	"tv.slide_deleted": "tv slide deleted removed",
	"tv.config_saved": "tv rotation saved",
	"tv.config_slide_added": "tv rotation slide added",
	"tv.config_slide_updated": "tv rotation slide edited updated",
	"tv.config_slide_moved": "tv rotation slide moved",
	"tv.config_slide_removed": "tv rotation slide removed",
	"tv.config_slides_reordered": "tv rotation reordered",
	"tv.pack_imported": "tv pack imported",
	"tv.transition_set": "tv transition set changed",
	"tv.device_paired": "tv paired",
	"tv.device_schedule_set": "tv schedule set",
	"tv.device_revoked": "tv revoked",
	"tv.device_deleted": "tv deleted removed",
	// space
	"wifi.updated": "wifi updated wi-fi",
	// chat
	"chatSuggestion.approved": "chat suggestion approved",
	"chatSuggestion.rejected": "chat suggestion rejected",
	"chatSuggestion.done": "chat suggestion done",
	"chatSuggestion.deleted": "chat suggestion deleted",
	"chatSuggestion.reclassified": "chat suggestion reclassified changed kind",
	// system
	"system.job_run": "job run",
	// cli
	"cli.login_approved": "approved cli login sign-in",
	"cli.login_denied": "denied cli login sign-in",
	"cli.signed_in": "signed in cli",
	"cli.session_revoked": "revoked cli session signed out",
	"cli.command_approved": "approved cli command",
	"cli.command_denied": "denied cli command",
};

/** The words of one label map for a key the row holds. A key the map does not
 *  name stays as written, as the title shows it. */
function wordFor(words: Record<string, string>, key: string): string {
	return Object.hasOwn(words, key) ? words[key] : key;
}

/** The words the details of a row show in its title: a field edit's field, an
 *  email's template, an onboarding step, a job and how its run went. */
function wordsOfDetails(details: ActivityDetails | undefined): string {
	switch (details?.type) {
		case "fieldEdit":
			return wordFor(FIELD_LABEL, details.field);
		case "email":
			return wordFor(EMAIL_LABEL, details.template);
		case "step":
			return wordFor(STEP_LABEL, details.stepId);
		case "job":
			return `${jobLabel(details.job)} ${details.outcome}`;
		case "chat":
			return details.previousKind === undefined
				? details.suggestionKind
				: `${details.previousKind} ${details.suggestionKind}`;
		default:
			return "";
	}
}

/** The words the row's title shows from its details, and a door's non-ok outcome. */
function detailWords(row: {
	details?: ActivityDetails | undefined;
	outcome?: Doc<"activityLog">["outcome"];
}): string {
	const outcome =
		row.outcome === undefined || row.outcome === "ok"
			? ""
			: OUTCOME_PHRASE[row.outcome];
	return `${wordsOfDetails(row.details)} ${outcome}`;
}

/** The people a row names, for its search text. `actor` is left out once the
 *  actor is erased, so their name leaves the text. Names only, never an email. */
export type SearchNames = {
	person?: Pick<Doc<"people">, "firstName" | "lastName">;
	actor?: Pick<Doc<"people">, "firstName" | "lastName">;
};

/** What a row's search text is built from: its kind, label, details and outcome. */
export type SearchRow = {
	kind: ActivityKind;
	label?: string | undefined;
	details?: ActivityDetails | undefined;
	outcome?: Doc<"activityLog">["outcome"];
};

/** The shortest word that gets suffixes, the shortest suffix added, and the
 *  longest term kept (the index ignores longer terms). Lengths count code points. */
const MIN_WORD_LENGTH = 3;
const MIN_SUFFIX_LENGTH = 2;
const MAX_TERM_LENGTH = 32;

/** Splits text into the terms the index sees: every run of letters or digits. */
const TERM_SEPARATOR = /[^\p{L}\p{N}]+/u;

/**
 * Adds word suffixes to a search text. Convex matches whole terms, and a
 * prefix only on the last term, so a query for "mail" would miss "email". The
 * terms are the runs of letters and digits (`TERM_SEPARATOR`). Each distinct
 * term of 3+ characters adds each of its suffixes of 2 to 32 characters. A term
 * over 32 characters is dropped (the index ignores it), but its suffixes of 32
 * characters or fewer are kept. Every token stays once: the terms first, in
 * order, then the suffixes. Idempotent: its own output comes back unchanged, so
 * a backfill can rerun.
 */
export function withSuffixes(text: string): string {
	const distinct = [...new Set(text.split(TERM_SEPARATOR))].filter(
		(term) => term !== ""
	);
	const words = distinct.filter(
		(term) => Array.from(term).length <= MAX_TERM_LENGTH
	);
	const suffixes: string[] = [];
	for (const term of distinct) {
		const characters = Array.from(term);
		if (characters.length < MIN_WORD_LENGTH) continue;
		for (
			let start = Math.max(1, characters.length - MAX_TERM_LENGTH);
			characters.length - start >= MIN_SUFFIX_LENGTH;
			start++
		)
			suffixes.push(characters.slice(start).join(""));
	}
	return [...new Set([...words, ...suffixes])].join(" ");
}

/**
 * The text a row is found by: its kind's words, its label, the words its
 * details show (`detailWords`), the person's full name and the actor's full
 * name. Lower-cased, each word once, with its suffixes (`withSuffixes`). Written
 * by `logActivity` and kept out of every read.
 */
export function searchTextOf(row: SearchRow, names: SearchNames): string {
	const parts = [
		KIND_WORDS[row.kind],
		row.label ?? "",
		detailWords(row),
		names.person === undefined ? "" : displayName(names.person),
		names.actor === undefined ? "" : displayName(names.actor),
	];
	const text = parts
		.join(" ")
		// oxlint-disable-next-line eslint/no-restricted-properties -- stored search text is matched, never shown, so this is data, not UI text
		.toLowerCase();
	return withSuffixes(text);
}

/**
 * The search text of a row as stored: its person and actor are read from the
 * `people` table, once each. A person who no longer exists adds no name.
 */
export async function searchTextFor(
	context: QueryCtx,
	row: SearchRow & {
		personId?: Id<"people"> | undefined;
		actorId?: Id<"people"> | undefined;
	}
): Promise<string> {
	const readers = readOnce(context);
	const person =
		row.personId === undefined ? null : await readers.person(row.personId);
	const actor =
		row.actorId === undefined ? null : await readers.person(row.actorId);
	return searchTextOf(row, {
		...(person !== null && { person }),
		...(actor !== null && { actor }),
	});
}
