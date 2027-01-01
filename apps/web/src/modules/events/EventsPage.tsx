import { EmptyState, FloatingToolbar, Table } from "@j-os/design-system";
import { useNavigate, useSearchParams } from "@solidjs/router";
import { createMemo, createSignal, type JSX, Show } from "solid-js";

import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { Can, useCan } from "../../lib/ability.tsx";
import { ActionButton } from "../../shared/actions/ActionButton.tsx";
import { bindKeysOf } from "../../shared/actions/sheetActions.tsx";
import {
	PAGE_TARGET,
	type ActionDescriptor,
	type PageTarget,
} from "../../shared/actions/shortcuts.ts";
import {
	createReviewRows,
	createSuggestionReview,
} from "../../shared/chatSuggestions/createSuggestionReview.ts";
import { SuggestionReviewSheet } from "../../shared/chatSuggestions/SuggestionSheet.tsx";
import { useQuery } from "../../shared/data/useQuery.ts";
import { createEntitySelection } from "../../shared/entity/createEntitySelection.ts";
import { useRowPrefetch } from "../../shared/entity/useRowPrefetch.ts";
import { ICONS } from "../../shared/icons.ts";
import { viewLogAction } from "../../shared/log/ViewLogAction.ts";

import { eventsEntity } from "./entity.ts";
import { createEventsPageActions } from "./eventActions.ts";
import { EVENTS_DEFAULT_SORT, eventColumns } from "./eventColumns.tsx";
import { eventRows, type EventRow } from "./eventRows.ts";
import { EventSheet } from "./EventSheet.tsx";
import styles from "./EventsPage.module.scss";

/**
 * Events module: a table of events (read-only for any member with space
 * access), with a board/admin "New event" action and a row-detail sheet.
 * Same shell as the Community console — no page title of its own (the sidebar
 * labels it); the top bar holds the primary action on the right, floating
 * over the page on a phone.
 */
/** The board's "View log": the events log, also on `L`. */
function EventsViewLog(): JSX.Element {
	const viewLog = viewLogAction("events", {
		can: useCan(),
		navigate: useNavigate(),
	});
	bindKeysOf([viewLog]).toPage("events-view-log");
	return (
		<Can I="view" the="Log">
			<ActionButton
				action={viewLog}
				target={PAGE_TARGET}
				variant="tertiary"
				iconOnPhone
			/>
		</Can>
	);
}

/** The page's floating toolbar: "View log" first, then "New event". Renders
 *  only while it has a control, so an empty pill never floats. */
function EventsToolbar(props: {
	newEvent: ActionDescriptor<PageTarget>;
}): JSX.Element {
	const can = useCan();
	return (
		<Show when={can.I("view").the("Log") || can.I("create").the("Events")}>
			<FloatingToolbar>
				<EventsViewLog />
				<Can I="create" the="Events">
					<ActionButton
						action={props.newEvent}
						target={PAGE_TARGET}
					/>
				</Can>
			</FloatingToolbar>
		</Show>
	);
}

const SUGGESTION_PARAM = "suggestion";

/** The table's rows and, for the board, the selection that reviews the ones the
 *  chat suggests. Its URL param is `suggestion`, apart from the events' own. */
function createEventRows(events: () => Doc<"events">[] | undefined) {
	const can = useCan();
	const [params] = useSearchParams();
	// Only the board reviews them, so members never run the query.
	const suggested = useQuery(
		api.chatSuggestions.listPendingEvents,
		{},
		() => ({ enabled: can.I("manage").the("Events") })
	);
	const requestedSuggestionId = createMemo(() => {
		const raw = params[SUGGESTION_PARAM];
		return typeof raw === "string" && raw !== ""
			? (raw as Id<"chatSuggestions">)
			: undefined;
	});
	const hasFallbackNeeded = createMemo(() => {
		const id = requestedSuggestionId();
		const list = suggested.data();
		return (
			id !== undefined &&
			list !== undefined &&
			!list.some((row) => row._id === id)
		);
	});
	const fallback = useQuery(
		api.chatSuggestions.get,
		() => ({ id: requestedSuggestionId()! }),
		() => ({
			enabled: can.I("manage").the("Events") && hasFallbackNeeded(),
		})
	);
	const liveSuggestions = createMemo(() => {
		const list = suggested.data();
		const extra = fallback.data();
		if (!list || !extra) return list;
		return list.some((row) => row._id === extra._id)
			? list
			: [...list, extra];
	});
	const reviewed = createReviewRows(liveSuggestions, SUGGESTION_PARAM);
	const selection = createEntitySelection<Doc<"chatSuggestions">>({
		rows: reviewed.rows,
		param: SUGGESTION_PARAM,
	});
	const [displayed, setDisplayed] = createSignal<EventRow[]>([]);
	const review = createSuggestionReview({
		// The arrows step through the suggestions only, not the events.
		displayed: () => displayed().flatMap((row) => row.suggestion ?? []),
		selection,
		hold: reviewed.hold,
	});
	const rows = createMemo(() => eventRows(events(), suggested.data() ?? []));
	return { rows, selection, review, setDisplayed };
}

export function EventsPage() {
	const events = useQuery(api.events.listEvents, {});
	const prefetchRow = useRowPrefetch(eventsEntity);

	const {
		selected,
		loading,
		open,
		openRow,
		openCreate,
		close,
		prebuild,
		intend,
	} = createEntitySelection<Doc<"events">>({
		rows: events.data,
		param: "event",
	});

	const {
		rows,
		selection: suggestion,
		review,
		setDisplayed,
	} = createEventRows(events.data);
	function openAny(row: EventRow): void {
		if (row.event) openRow(row.event);
		else suggestion.openRow(row.suggestion);
	}

	const newEvent = createEventsPageActions({
		openCreate,
		isSheetOpen: () => open() || suggestion.open(),
	});
	return (
		<div class={styles.console}>
			<div class={styles.bar}>
				<EventsToolbar newEvent={newEvent} />
			</div>
			<div class={styles.panel}>
				<Table.Root
					columns={eventColumns()}
					data={rows()}
					getRowId={(row) => row._id}
					initialColumnSorting={EVENTS_DEFAULT_SORT}
					groupBy="phase"
					focusableRows
					onDisplayedRowsChange={setDisplayed}
					suppressFocus={open() || suggestion.open()}
					onRowClick={openAny}
					onRowActivate={openAny}
					onRowHoverIntent={(row) => {
						if (!row.event) return;
						prefetchRow(row.event);
						intend();
					}}
					onFocusedRowChange={(row) => {
						if (row?.event) prefetchRow(row.event);
					}}
				>
					<Table.Empty>
						<EmptyState
							icon={ICONS.events}
							title="No events yet"
							description="Create one to get started."
						/>
					</Table.Empty>
				</Table.Root>
			</div>
			<EventSheet
				open={open()}
				prebuild={prebuild()}
				onOpenChange={(isOpen) => {
					if (!isOpen) close();
				}}
				event={selected()}
				loading={loading()}
			/>
			<SuggestionReviewSheet selection={suggestion} review={review} />
		</div>
	);
}
