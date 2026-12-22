import type { Doc } from "../../../convex/_generated/dataModel";
import { suggestionSummary } from "../../../convex/lib/chat/suggestion.ts";
import { stateOf } from "../../../convex/lib/chat/suggestionState.ts";
import { formatZoned } from "../../../convex/lib/time.ts";
import { formatDate } from "../time.ts";

type Suggestion = Doc<"chatSuggestions">;

export type EventPayload = Extract<
	Suggestion["payload"],
	{ kind: "event" }
>["event"];

const KIND_LABELS = {
	event: "Event",
	congrats: "Congrats",
	opinion: "Opinion",
} as const satisfies Record<Suggestion["kind"], string>;

/** Every kind of suggestion, in the order the board reads them. */
export const SUGGESTION_KINDS = Object.keys(
	KIND_LABELS
) as (keyof typeof KIND_LABELS)[];

export function kindLabel(
	kind: Suggestion["kind"]
): (typeof KIND_LABELS)[typeof kind] {
	return KIND_LABELS[kind];
}

/** The event part of a suggestion, or `undefined` for any other kind. */
export function eventOf(row: Suggestion): EventPayload | undefined {
	return row.payload.kind === "event" ? row.payload.event : undefined;
}

/** One line naming what a suggestion is about. */
export function summaryOf(row: Suggestion): string {
	return suggestionSummary(row.payload);
}

/** The review sheet's title. A congrats is titled by its kind: its summary is a
 *  whole quote, which the sheet shows below anyway. */
export function titleOf(row: Suggestion): string {
	return row.kind === "congrats" ? kindLabel(row.kind) : summaryOf(row);
}

/** The small print under the summary: what it is, and until when it is or was on the TV. */
export function detailOf(row: Suggestion): string {
	const state = stateOf(row, Date.now());
	if (state.kind === "onTv")
		return `${factOf(row)} · On the TV until ${formatDate(state.until)}`;
	if (state.kind === "offTv")
		return `${factOf(row)} · Off the TV since ${formatDate(state.until)}`;
	return factOf(row);
}

/** When the event is, which milestone, or how long a thread. */
function factOf(row: Suggestion): string {
	const { payload, citedMessages } = row;
	if (payload.kind === "event")
		return payload.event.startsAtLocal === undefined
			? "No date"
			: formatZoned(payload.event.startsAtLocal);
	return payload.kind === "congrats"
		? payload.congrats.milestoneType
		: `${String(citedMessages.length)} messages`;
}
