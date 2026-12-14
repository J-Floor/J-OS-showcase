/** A rendered line of the rail: a day header, or one entry. `index` is its
 *  position in the whole list, headers included, which the virtualiser keys on.
 *  A day header carries how many entries sit under it, whether they are
 *  hidden (a collapsed day), and whether the day may gain entries from the next
 *  page (only the oldest loaded day can). */
export type TimelineItem<Entry> =
	| {
			kind: "day";
			key: string;
			at: number;
			index: number;
			count: number;
			collapsed: boolean;
			isOpenEnded: boolean;
	  }
	| { kind: "entry"; entry: Entry; index: number };

/** The local calendar day an instant falls on, as a key that compares equal for
 *  the same day. */
// dry-ignore -- a local-day key; the app's month key reads alike, but the design system cannot import app code
export function dayKey(at: number): string {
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

/** Splits sorted entries into runs of one local calendar day, each in order. */
function dayRuns<Entry extends { at: number }>(
	entries: readonly Entry[]
): Entry[][] {
	const runs: Entry[][] = [];
	let run: Entry[] | undefined;
	let runDay: string | undefined;
	for (const entry of entries) {
		const day = dayKey(entry.at);
		if (run === undefined || day !== runDay) {
			run = [];
			runs.push(run);
			runDay = day;
		}
		run.push(entry);
	}
	return runs;
}

/** Appends a day's header, then its entry lines unless the day is collapsed. */
function pushDay<Entry extends { at: number }>(
	items: TimelineItem<Entry>[],
	run: readonly Entry[],
	collapsed: ReadonlySet<string>,
	isOpenEnded: boolean
): void {
	const first = run.at(0);
	if (first === undefined) return;
	const day = dayKey(first.at);
	const isCollapsed = collapsed.has(day);
	items.push({
		kind: "day",
		key: day,
		at: first.at,
		index: items.length,
		count: run.length,
		collapsed: isCollapsed,
		isOpenEnded,
	});
	if (isCollapsed) return;
	for (const entry of run) {
		items.push({ kind: "entry", entry, index: items.length });
	}
}

/** Lays out already-sorted entries as rail lines, with a day header in front
 *  of the first entry of each local calendar day when `groupByDay` is set.
 *  A repeated id is dropped before the day headers, so a day never gets a
 *  header with no entry under it. A day whose key is in `collapsed` keeps its
 *  header (with its count) and loses its entry lines. With `hasMore`, the
 *  oldest day is marked as one that may continue on the next page. */
export function buildTimelineItems<Entry extends { at: number; id: string }>(
	entries: readonly Entry[],
	shouldGroupByDay: boolean,
	collapsed: ReadonlySet<string> = new Set(),
	hasMore = false
): TimelineItem<Entry>[] {
	const unique = firstOfEachId(entries);
	if (!shouldGroupByDay) {
		return unique.map((entry, index): TimelineItem<Entry> => ({
			kind: "entry",
			entry,
			index,
		}));
	}
	const items: TimelineItem<Entry>[] = [];
	const runs = dayRuns(unique);
	for (const [position, run] of runs.entries()) {
		pushDay(items, run, collapsed, hasMore && position === runs.length - 1);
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
