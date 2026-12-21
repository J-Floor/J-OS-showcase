import { fieldColumn, type JfColumnDefinition } from "@j-os/design-system";
import { Show } from "solid-js";

import { SITE_TIMEZONE } from "../../../convex/lib/time.ts";
import { formatDateIn } from "../../shared/time.ts";

import styles from "./eventColumns.module.scss";
import type { EventRow } from "./eventRows.ts";
import { eventFields } from "./fields.ts";

/** The accordion buckets, in display order: what the chat suggests, then the
 *  events by phase. A phase is compared against the cached
 *  UTC epochs (`startsAt`/`endsAt`), which are zone-independent instants — so
 *  "current" means the event is physically happening now regardless of the
 *  admin's browser zone. */
const phaseOptions = [
	{ value: "suggested", label: "Suggested" },
	{ value: "future", label: "Future" },
	{ value: "current", label: "Current" },
	{ value: "past", label: "Past" },
] as const;

type EventPhase = (typeof phaseOptions)[number]["value"];

function eventPhase(row: EventRow, now: number): EventPhase {
	if (row.suggestion) return "suggested";
	if (now < row.startsAt) return "future";
	return now > row.endsAt ? "past" : "current";
}

/** The day as the table writes it; a suggestion can lack one. */
function dayText(at: number | undefined): string {
	return at === undefined ? "No date" : formatDateIn(at, SITE_TIMEZONE);
}

/** Newest first, in every phase group: the groups render over the one sorted
 *  row model, so a sort orders the rows within each group. Applied as the
 *  table's initial column sort, so the header shows it and a sort the user
 *  picks replaces it. */
export const EVENTS_DEFAULT_SORT = [{ id: "startsAt", desc: true }];

/**
 * Events table columns: the hidden phase grouping column, name, and the
 * start/end dates.
 */
export function eventColumns(): JfColumnDefinition<EventRow>[] {
	// `now` is captured per build, and the columns rebuild only when what they
	// read changes. An event silently crossing future→current→past won't
	// re-bucket until then — fine for a board tool that refetches often, and
	// phase boundaries fall on the event's own start/end, not every tick.
	const now = Date.now();
	return [
		{
			// Hidden grouping column (`Table` hides whatever it groups by): the
			// derived phase must live in a column for `groupBy="phase"` to
			// resolve — it is not shown as a cell, only as the accordion header.
			id: "phase",
			header: "Phase",
			dataType: "enum",
			enumOptions: phaseOptions,
			accessorFn: (row) => eventPhase(row, now),
		},
		// The name takes what the dates leave; the dates are exactly as wide
		// as the longest date they show.
		fieldColumn(eventFields.name, {
			accessorKey: "name",
			dataType: "string",
			cell: (info) => (
				<>
					{info.row.original.name}
					<Show
						when={
							info.row.original.suggestion &&
							info.row.original.note
						}
					>
						{(note) => <span class={styles.note}>{note()}</span>}
					</Show>
				</>
			),
		}),
		fieldColumn(eventFields.startsAt, {
			accessorKey: "startsAt",
			dataType: "date",
			size: "content",
			sortUndefined: "last",
			cell: (info) => dayText(info.row.original.startsAt),
			measureText: (row) => dayText(row.startsAt),
		}),
		fieldColumn(eventFields.endsAt, {
			accessorKey: "endsAt",
			dataType: "date",
			size: "content",
			sortUndefined: "last",
			cell: (info) => dayText(info.row.original.endsAt),
			measureText: (row) => dayText(row.endsAt),
		}),
	];
}
