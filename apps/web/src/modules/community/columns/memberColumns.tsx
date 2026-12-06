import {
	fieldColumn,
	type EnumOption,
	type JfColumnDefinition,
} from "@j-os/design-system";
import { For, createSignal } from "solid-js";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { RosterGroup } from "../../../../convex/lib/rosterDecisions.ts";
import type { PersonRow } from "../../../../convex/people.ts";
import { actionsColumn } from "../../../shared/actions/actionsColumn.ts";
import {
	RowActionButton,
	RowActions,
} from "../../../shared/actions/RowActions.tsx";
import { SHORT_TEXT_SIZE } from "../../../shared/columnSizes.ts";
import { ChangeRoleDialog } from "../actions/ChangeRoleDialog.tsx";
import type { RoleMove } from "../actions/ChangeRoleDialog.tsx";
import { useMemberActions } from "../actions/memberActions.ts";
import { useTriage, type MoveResult, type Triage } from "../actions/triage.ts";
import { personFields } from "../fields.ts";

import { flagsColumn } from "./flagsColumn.tsx";
import { joinedColumn } from "./joinedColumn.ts";
import { ventureColumns } from "./ventureColumns.tsx";

type TransitionEvent = Parameters<Triage["moveMany"]>[1];

/** The machine event a role-dialog choice travels. */
function eventFor(move: RoleMove): TransitionEvent {
	if (move.kind === "extendWindow")
		return { type: "EXTEND_WINDOW", until: move.until };
	return move.kind === "role"
		? { type: "SET_ROLE", tier: move.tier }
		: { type: move.event };
}

/** Turn the dialog's choice into one batch move for one row or many, all or
 *  none; resolves to the failure so the dialog can show why. */
export async function applyMove(
	triage: Triage,
	ids: Id<"people">[],
	move: RoleMove
): Promise<MoveResult> {
	return triage.moveMany(ids, eventFor(move));
}

const MEMBER_ACTION_COUNT = 3;

/** Group order for the hidden grouping column: board, admins, staff, core
 * members, members, then the kicked-out archive at the bottom. Alumni and
 * Kicked out are separate groups: `MARK_LEFT` and `KICK_OUT` are separate
 * events because the difference matters (the backend's `rosterGroup`). */
const groupOptions = [
	{ value: "board", label: "Board" },
	{ value: "admin", label: "Admins" },
	{ value: "staff", label: "Staff" },
	{ value: "core", label: "Core members" },
	{ value: "member", label: "Members" },
	{ value: "not_onboarded", label: "Approved, haven't onboarded" },
	{ value: "alumni", label: "Alumni" },
	{ value: "kicked_out", label: "Kicked out" },
] as const satisfies readonly EnumOption<RosterGroup>[];

/** Per-row actions for the Members tab: view agreement / change role / kick
 * out. Labels, icons and availability all come from `useMemberActions`, shared
 * with the batch bar and the (future) key bindings — this component just
 * renders whatever it offers. */
function MemberActions(props: { row: PersonRow }) {
	const triage = useTriage();
	const [roleOpen, setRoleOpen] = createSignal(false);
	const memberActions = useMemberActions({
		onChangeRole: () => {
			setRoleOpen(true);
		},
	});
	return (
		<RowActions>
			<For each={memberActions.actions()}>
				{(action) => (
					<RowActionButton action={action} row={props.row} />
				)}
			</For>
			<ChangeRoleDialog
				open={roleOpen()}
				onOpenChange={setRoleOpen}
				states={[`${props.row.tier}.${props.row.stage}`]}
				count={1}
				onMove={(move) => applyMove(triage, [props.row._id], move)}
			/>
		</RowActions>
	);
}

/**
 * Member table columns.
 *
 * A function rather than a constant so it stays symmetrical with
 * {@link guestColumns}, which has to be one — and so the venture columns below
 * are built once per call rather than shared by reference across two tables.
 */
export function memberColumns(): JfColumnDefinition<PersonRow>[] {
	return [
		{
			// Hidden grouping column — board / members / kicked-out. Derived (not a
			// raw field) so kicked-out applicants get their own bucket. Group order
			// follows `enumOptions`.
			id: "group",
			header: "Group",
			dataType: "enum",
			enumOptions: groupOptions,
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
		fieldColumn(personFields.ventureName, {
			dataType: "string",
			size: SHORT_TEXT_SIZE,
			measureText: false,
			accessorFn: (row) => row.venture?.name ?? "",
		}),
		...ventureColumns<PersonRow>(),
		joinedColumn<PersonRow>(),
		// The agreement, change role, and kick out.
		...actionsColumn<PersonRow>({
			count: MEMBER_ACTION_COUNT,
			cell: (info) => <MemberActions row={info.row.original} />,
		}),
	];
}
