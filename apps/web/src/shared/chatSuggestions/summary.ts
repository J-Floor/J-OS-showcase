import type { Doc } from "../../../convex/_generated/dataModel";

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
	const { payload } = row;
	if (payload.kind === "event") return payload.event.name;
	if (payload.kind === "congrats")
		return `${payload.congrats.founderName}: ${payload.congrats.milestoneType}`;
	return payload.opinion.title;
}
