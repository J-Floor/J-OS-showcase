import { Table, type JfColumnDefinition } from "@j-os/design-system";
import { Show } from "solid-js";

import { api } from "../../../convex/_generated/api";
import type { Doc } from "../../../convex/_generated/dataModel";
import { formatZoned } from "../../../convex/lib/time.ts";
import { EventSuggestionBadges } from "../../shared/chatSuggestions/EventSuggestionBadges.tsx";
import { SuggestionSheet } from "../../shared/chatSuggestions/SuggestionSheet.tsx";
import { eventOf } from "../../shared/chatSuggestions/summary.ts";
import { useQuery } from "../../shared/data/useQuery.ts";
import { createEntitySelection } from "../../shared/entity/createEntitySelection.ts";

import styles from "./SuggestedEvents.module.scss";

type Suggestion = Doc<"chatSuggestions">;

/** The raw IXDTF start, so the column sorts by time, not by its text. */
function startOf(row: Suggestion): string {
	return eventOf(row)?.startsAtLocal ?? "";
}

function Flags(props: { row: Suggestion }) {
	return (
		<span class={styles.badges}>
			<Show when={eventOf(props.row)}>
				{(event) => <EventSuggestionBadges event={event()} />}
			</Show>
		</span>
	);
}

const columns: JfColumnDefinition<Suggestion>[] = [
	{
		id: "name",
		header: "Suggested event",
		dataType: "string",
		accessorFn: (row) => eventOf(row)?.name ?? "",
	},
	{
		id: "when",
		header: "When",
		dataType: "string",
		size: "content",
		accessorFn: startOf,
		cell: (info) => {
			const startsAtLocal = info.getValue<string>();
			return startsAtLocal === ""
				? "No date"
				: formatZoned(startsAtLocal);
		},
	},
	{
		id: "flags",
		header: () => <span class={styles.srOnly}>Flags</span>,
		dataType: "string",
		size: "content",
		enableSorting: false,
		accessorFn: () => "",
		cell: (info) => <Flags row={info.row.original} />,
	},
];

/**
 * The board's "Suggested" block above the events table: event suggestions the
 * chat produced that nobody has decided yet. Mount it only for the board, so
 * members never run the query. Renders nothing while there are none. Its
 * selection is the `suggestion` URL param, apart from the table's `event`.
 */
export function SuggestedEvents() {
	const suggestions = useQuery(api.chatSuggestions.listPendingEvents, {});
	const { selected, loading, open, openRow, close } =
		createEntitySelection<Suggestion>({
			rows: suggestions.data,
			param: "suggestion",
		});
	return (
		<>
			<Show when={(suggestions.data() ?? []).length > 0}>
				<section class={styles.suggested}>
					<h2 class={styles.heading}>Suggested</h2>
					<Table.Root
						columns={columns}
						data={suggestions.data() ?? []}
						getRowId={(row) => row._id}
						focusableRows
						suppressFocus={open()}
						onRowClick={openRow}
						onRowActivate={openRow}
					/>
				</section>
			</Show>
			<SuggestionSheet
				open={open()}
				onOpenChange={(isOpen) => {
					if (!isOpen) close();
				}}
				suggestion={selected()}
				loading={loading()}
			/>
		</>
	);
}
