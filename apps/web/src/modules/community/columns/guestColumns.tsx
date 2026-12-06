import {
	type EnumOption,
	fieldColumn,
	type JfColumnDefinition,
} from "@j-os/design-system";
import { For } from "solid-js";

import type { RosterGroup } from "../../../../convex/lib/rosterDecisions.ts";
import type { PersonRow } from "../../../../convex/people.ts";
import { actionsColumn } from "../../../shared/actions/actionsColumn.ts";
import {
	RowActionButton,
	RowActions,
} from "../../../shared/actions/RowActions.tsx";
import { SHORT_TEXT_SIZE } from "../../../shared/columnSizes.ts";
import { formatDistance } from "../../../shared/time.ts";
import { useGuestActions } from "../actions/guestActions.ts";
import { personFields } from "../fields.ts";
import { latestNote } from "../noteAuthor.ts";

import { NotesCell } from "./applicationColumns.tsx";
import { flagsColumn } from "./flagsColumn.tsx";
import { hostValue } from "./hostOptions.ts";
import { HostSelectCell } from "./HostSelectCell.tsx";
import { joinedColumn } from "./joinedColumn.ts";
import { ventureColumns } from "./ventureColumns.tsx";

const GUEST_ACTION_COUNT = 3;

const statusOptions = [
	{ value: "active", label: "Current" },
	{ value: "not_onboarded", label: "Never onboarded" },
	{ value: "expired", label: "Expired" },
	{ value: "alumni", label: "Alumni" },
	{ value: "kicked_out", label: "Kicked out" },
] as const satisfies readonly EnumOption<RosterGroup>[];

/**
 * Per-row actions for the Guests tab: upgrade to member / kick out / view
 * agreement. Labels, icons, availability and key bindings all come from
 * `useGuestActions`, shared with the batch bar and the sheet footer — this
 * component just renders whatever it offers, in one consistent order with the
 * Members tab.
 */
function GuestActions(props: { row: PersonRow }) {
	const guestActions = useGuestActions();
	return (
		<RowActions>
			<For each={guestActions.actions()}>
				{(action) => (
					<RowActionButton action={action} row={props.row} />
				)}
			</For>
		</RowActions>
	);
}

/** What the "Time remaining" cell shows: the time left on the guest's
 *  access, or a dash when it has no end. */
function timeRemainingText(row: PersonRow): string {
	return row.accessUntil ? formatDistance(row.accessUntil) : "—";
}

/**
 * Guest table columns.
 *
 * A FACTORY, not a constant, because "Hosted by" is an enum whose options are
 * the people who may host — a fact that only exists at runtime. The alternative is
 * what it was: a free-text column whose filter offered a text box for a field
 * that can only ever hold one of six people, so filtering to a host meant
 * typing their name exactly and getting nothing when you typed the surname.
 *
 * `hosts` comes from `people.listHosts`.
 */
export function guestColumns(
	hosts: readonly EnumOption[]
): JfColumnDefinition<PersonRow>[] {
	return [
		{
			// Hidden grouping column — active above expired (group order from
			// `enumOptions`).
			id: "guestStatus",
			header: "Status",
			dataType: "enum",
			enumOptions: statusOptions,
			accessorFn: (row) => row.group,
		},
		fieldColumn(personFields.firstName, {
			accessorKey: "firstName",
			dataType: "string",
		}),
		fieldColumn(personFields.lastName, {
			accessorKey: "lastName",
			dataType: "string",
		}),
		flagsColumn<PersonRow>(),
		fieldColumn(personFields.timeRemaining, {
			dataType: "number",
			size: "content",
			// Coalesce to 0 so the accessor's value type is `number` (keeps the
			// JfColumnDefinition generics happy); the cell branches on the raw field.
			accessorFn: (row) => row.accessUntil ?? 0,
			cell: (info) => timeRemainingText(info.row.original),
			measureText: timeRemainingText,
			measureVolatile: true,
		}),
		fieldColumn(personFields.ventureName, {
			dataType: "string",
			size: SHORT_TEXT_SIZE,
			measureText: false,
			accessorFn: (row) => row.venture?.name ?? "",
		}),
		fieldColumn(personFields.hostedById, {
			// Editable where the backend lets a host be set (`canSetHost`): the host
			// who vouches for this guest. Click is kept on the cell (not the row) so
			// editing doesn't open the detail sheet.
			//
			// Filters on the host's ID, not their name. The cell renders the name, so
			// a rename never breaks a saved filter — and the legacy `hostedBy` string
			// (imported rows whose host was never resolved) falls into an
			// "Unresolved" bucket rather than dragging every unresolved name into the
			// option list one at a time.
			dataType: "enum",
			enumOptions: hosts,
			disableRowClick: true,
			size: 180,
			accessorFn: (row) => hostValue(row),
			cell: (info) => <HostSelectCell row={info.row.original} />,
		}),
		...ventureColumns<PersonRow>(),
		fieldColumn(personFields.notes, {
			// The board's attributed notes thread (shared with the other tabs). The
			// Guests tab doesn't bind the `n` shortcut, so no peek chip is shown.
			dataType: "string",
			disableRowClick: true,
			size: { min: 240, weight: 2 },
			measureText: false,
			// Sort/filter on the latest note's text — what the cell shows.
			accessorFn: (row) => latestNote(row)?.text ?? "",
			cell: (info) => (
				<NotesCell row={info.row.original} showShortcutHint={false} />
			),
		}),
		joinedColumn<PersonRow>(),
		// The agreement, upgrade to member, and kick out.
		...actionsColumn<PersonRow>({
			count: GUEST_ACTION_COUNT,
			cell: (info) => <GuestActions row={info.row.original} />,
		}),
	];
}
