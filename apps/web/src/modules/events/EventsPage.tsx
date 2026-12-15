import { EmptyState, FloatingToolbar, Table } from "@j-os/design-system";
import { useNavigate } from "@solidjs/router";
import { type JSX, Show } from "solid-js";

import { api } from "../../../convex/_generated/api";
import type { Doc } from "../../../convex/_generated/dataModel";
import { Can, useCan } from "../../lib/ability.tsx";
import { ActionButton } from "../../shared/actions/ActionButton.tsx";
import { bindKeysOf } from "../../shared/actions/sheetActions.tsx";
import {
	PAGE_TARGET,
	type ActionDescriptor,
	type PageTarget,
} from "../../shared/actions/shortcuts.ts";
import { useQuery } from "../../shared/data/useQuery.ts";
import { createEntitySelection } from "../../shared/entity/createEntitySelection.ts";
import { useRowPrefetch } from "../../shared/entity/useRowPrefetch.ts";
import { ICONS } from "../../shared/icons.ts";
import { viewLogAction } from "../../shared/log/ViewLogAction.ts";

import { eventsEntity } from "./entity.ts";
import { createEventsPageActions } from "./eventActions.ts";
import { EVENTS_DEFAULT_SORT, eventColumns } from "./eventColumns.tsx";
import { EventSheet } from "./EventSheet.tsx";
import styles from "./EventsPage.module.scss";
import { SuggestedEvents } from "./SuggestedEvents.tsx";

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

	const newEvent = createEventsPageActions({
		openCreate,
		isSheetOpen: open,
	});
	return (
		<div class={styles.console}>
			<div class={styles.bar}>
				<EventsToolbar newEvent={newEvent} />
			</div>
			<Can I="manage" the="Events">
				<SuggestedEvents />
			</Can>
			<div class={styles.panel}>
				<Table.Root
					columns={eventColumns()}
					data={events.data()}
					getRowId={(row) => row._id}
					initialColumnSorting={EVENTS_DEFAULT_SORT}
					groupBy="phase"
					focusableRows
					suppressFocus={open()}
					onRowClick={openRow}
					onRowActivate={openRow}
					onRowHoverIntent={(row) => {
						prefetchRow(row);
						intend();
					}}
					onFocusedRowChange={prefetchRow}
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
		</div>
	);
}
