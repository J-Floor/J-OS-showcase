/** A rendered line of the rail: a day header, or one entry. `index` is its
 *  position in the whole list, headers included, which the virtualiser keys on. */
export type TimelineItem<Entry> =
	| { kind: "day"; key: string; at: number; index: number }
	| { kind: "entry"; entry: Entry; index: number };

// dry-ignore -- a local-day key; the app's month key reads alike, but the design system cannot import app code
function dayKey(at: number): string {
	const date = new Date(at);
	return `${String(date.getFullYear())}-${String(date.getMonth())}-${String(date.getDate())}`;
}

/** Keeps the first entry of each id, in the order given: the rail keys its
 *  lines by id, so a repeat would collide, and the first one wins. */
export function firstOfEachId<Entry extends { id: string }>(
	entries: readonly Entry[]
): Entry[] {
	const seen = new Set<string>();
	return entries.filter((entry) => {
		if (seen.has(entry.id)) return false;
		seen.add(entry.id);
		return true;
	});
}

/** Lays out already-sorted entries as rail lines, with a day header in front
 *  of the first entry of each local calendar day when `groupByDay` is set.
 *  A repeated id is dropped before the day headers, so a day never gets a
 *  header with no entry under it. */
export function buildTimelineItems<Entry extends { at: number; id: string }>(
	entries: readonly Entry[],
	shouldGroupByDay: boolean
): TimelineItem<Entry>[] {
	const items: TimelineItem<Entry>[] = [];
	let currentDay: string | undefined;
	for (const entry of firstOfEachId(entries)) {
		if (shouldGroupByDay) {
			const day = dayKey(entry.at);
			if (day !== currentDay) {
				currentDay = day;
				items.push({
					kind: "day",
					key: day,
					at: entry.at,
					index: items.length,
				});
			}
		}
		items.push({ kind: "entry", entry, index: items.length });
	}
	return items;
}

/** A stable identity for a line: a day key, or an entry id. Rows keyed this
 *  way keep their DOM (and focus) when the list around them changes. */
export function lineKey<Entry extends { id: string }>(
	line: TimelineItem<Entry>
): string {
	return line.kind === "day" ? `day:${line.key}` : `entry:${line.entry.id}`;
}

type LineOfKind<Entry, Kind extends TimelineItem<Entry>["kind"]> = Extract<
	TimelineItem<Entry>,
	{ kind: Kind }
>;

function isOfKind<Entry, Kind extends TimelineItem<Entry>["kind"]>(
	line: TimelineItem<Entry>,
	kind: Kind
): line is LineOfKind<Entry, Kind> {
	return line.kind === kind;
}

/** Narrows a line to one kind, for `Show` (keeps the type). */
export function lineOfKind<Entry, Kind extends TimelineItem<Entry>["kind"]>(
	line: TimelineItem<Entry>,
	kind: Kind
): LineOfKind<Entry, Kind> | undefined {
	return isOfKind(line, kind) ? line : undefined;
}
