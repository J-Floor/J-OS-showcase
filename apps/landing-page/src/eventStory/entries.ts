import { eventGroups, type HouseEvent } from "../content.ts";

/** An event as a story shows it: coming first, then what happened. */
export type Entry = { event: HouseEvent; isPast: boolean };

export function entriesOf(events: HouseEvent[], now: number): Entry[] {
	const { upcoming, recent } = eventGroups(events, now);
	return [
		...upcoming.map((event) => ({ event, isPast: false })),
		...recent.map((event) => ({ event, isPast: true })),
	];
}
