import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { utcFromLocal } from "../../../convex/lib/time.ts";
import type { EventPayload } from "../../shared/chatSuggestions/summary.ts";

type Suggestion = Doc<"chatSuggestions">;

/** A row of the events table: an event, or one the chat suggests. */
export type EventRow =
	| (Pick<Doc<"events">, "_id" | "name" | "startsAt" | "endsAt"> & {
			event: Doc<"events">;
			suggestion?: undefined;
	  })
	| {
			_id: Id<"chatSuggestions">;
			name: string;
			startsAt?: number | undefined;
			endsAt?: number | undefined;
			/** Set when it is about an event that is already announced. */
			note?: string | undefined;
			suggestion: Suggestion;
			event?: undefined;
	  };

const NOTES = {
	new: undefined,
	change: "Changes an event",
	cancel: "Cancels an event",
} as const satisfies Record<EventPayload["eventKind"], string | undefined>;

function epochOf(local: string | undefined): number | undefined {
	return local === undefined ? undefined : utcFromLocal(local);
}

/** The table's rows: what the chat suggests, then the events. */
export function eventRows(
	events: Doc<"events">[] | undefined,
	suggestions: Suggestion[]
): EventRow[] | undefined {
	return (
		events && [
			...suggestions.flatMap((suggestion): EventRow[] => {
				const { payload } = suggestion;
				if (payload.kind !== "event") return [];
				const { name, startsAtLocal, endsAtLocal, eventKind } =
					payload.event;
				return [
					{
						_id: suggestion._id,
						name,
						startsAt: epochOf(startsAtLocal),
						endsAt: epochOf(endsAtLocal),
						note: NOTES[eventKind],
						suggestion,
					},
				];
			}),
			...events.map((event): EventRow => ({
				_id: event._id,
				name: event.name,
				startsAt: event.startsAt,
				endsAt: event.endsAt,
				event,
			})),
		]
	);
}
