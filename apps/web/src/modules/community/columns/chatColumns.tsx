import { IconButton, type JfColumnDefinition } from "@j-os/design-system";
import { createSignal, Show, type JSX } from "solid-js";

import type { Doc } from "../../../../convex/_generated/dataModel";
import { suggestionSource } from "../../../../convex/lib/chat/suggestion.ts";
import { actionsColumn } from "../../../shared/actions/actionsColumn.ts";
import { RowActions } from "../../../shared/actions/RowActions.tsx";
import {
	Sender,
	senderLabel,
} from "../../../shared/chatSuggestions/Sender.tsx";
import {
	detailOf,
	kindLabel,
	SUGGESTION_KINDS,
	summaryOf,
} from "../../../shared/chatSuggestions/summary.ts";
import type { SuggestionActions } from "../../../shared/chatSuggestions/useSuggestionActions.ts";
import { useConfirm } from "../../../shared/confirm.tsx";
import { labelsFor } from "../../../shared/enumLabels.ts";
import { ICONS } from "../../../shared/icons.ts";
import { formatDate } from "../../../shared/time.ts";

import styles from "./chatColumns.module.scss";

type Suggestion = Doc<"chatSuggestions">;

/** Row buttons a suggestion can show: Reject while pending, Delete once an
 *  approved congrats or opinion is done with. Never both. */
const CHAT_ACTION_COUNT = 1;

/** The groups, in the order the board works through them. */
const STATUS_VALUES = [
	"pending",
	"approved",
	"done",
	"rejected",
] as const satisfies readonly Suggestion["status"][];
const STATUS_LABELS = labelsFor(STATUS_VALUES);
const STATUS_OPTIONS = STATUS_VALUES.map((value) => ({
	value,
	label: STATUS_LABELS[value],
}));

const KIND_OPTIONS = SUGGESTION_KINDS.map((kind) => ({
	value: kind,
	label: kindLabel(kind),
}));

/** Who it comes from, as text: what the From column sorts and measures by. */
function sourceText(row: Suggestion): string {
	const source = suggestionSource(row.citedMessages);
	if (source === null) return "";
	return "people" in source
		? `${String(source.people)} people`
		: senderLabel(source.name);
}

function Source(props: { row: Suggestion }): JSX.Element {
	function sender() {
		const source = suggestionSource(props.row.citedMessages);
		return source !== null && "name" in source ? source : undefined;
	}
	return (
		<Show when={sender()} fallback={sourceText(props.row)}>
			{(from) => <Sender name={from().name} id={from().id} />}
		</Show>
	);
}

/** Whether Delete is on offer: only a finished congrats or opinion has a
 *  row of its own to remove (an approved event lives on as the event). */
function canRemove(row: Suggestion): boolean {
	return row.status === "approved" && row.kind !== "event";
}

type BusyRows = {
	has: (id: string) => boolean;
	add: (id: string) => void;
	remove: (id: string) => void;
};

/** The ids of the rows whose action is running: one row finishing does not
 *  clear another's spinner. */
function createBusyRows(): BusyRows {
	const [ids, setIds] = createSignal<ReadonlySet<string>>(new Set());
	return {
		has: (id) => ids().has(id),
		add: (id) => {
			setIds((current) => new Set(current).add(id));
		},
		remove: (id) => {
			setIds((current) => {
				const next = new Set(current);
				next.delete(id);
				return next;
			});
		},
	};
}

/**
 * A suggestion's row buttons. Approve is not among them: it needs the
 * fields the board edits in the sheet. A refusal shows in the tab's
 * `actions.error`, above the table.
 */
function ChatRowActions(props: {
	row: Suggestion;
	actions: SuggestionActions;
	/** The rows whose action is running. */
	busy: BusyRows;
}): JSX.Element {
	function isBusy(): boolean {
		return props.busy.has(props.row._id);
	}
	async function track(action: Promise<boolean>): Promise<void> {
		props.busy.add(props.row._id);
		// `action` settles with whether it went through; it never rejects.
		await action;
		props.busy.remove(props.row._id);
	}
	const confirm = useConfirm();
	async function remove(): Promise<void> {
		const isConfirmed = await confirm({
			title: "Delete this suggestion?",
			message: `"${summaryOf(props.row)}" will be removed from the list.`,
			confirmLabel: "Delete",
			tone: "danger",
		});
		if (isConfirmed)
			await track(props.actions.remove({ id: props.row._id }));
	}
	return (
		<RowActions>
			<Show when={props.row.status === "pending"}>
				<IconButton
					tooltipLabel="Reject"
					isLoading={isBusy()}
					onClick={() =>
						void track(props.actions.reject({ id: props.row._id }))
					}
				>
					{ICONS.decline}
				</IconButton>
			</Show>
			<Show when={canRemove(props.row)}>
				<IconButton
					tooltipLabel="Delete"
					isLoading={isBusy()}
					onClick={() => void remove()}
				>
					{ICONS.delete}
				</IconButton>
			</Show>
		</RowActions>
	);
}

/**
 * Columns of the "From the chat" table. Grouped by status (the hidden
 * `status` column), in the order of {@link STATUS_OPTIONS}.
 */
export function chatColumns(
	actions: SuggestionActions
): JfColumnDefinition<Suggestion>[] {
	const busy = createBusyRows();
	return [
		{
			accessorKey: "status",
			header: "Status",
			dataType: "enum",
			enumOptions: STATUS_OPTIONS,
		},
		{
			accessorKey: "kind",
			header: "Kind",
			dataType: "enum",
			enumOptions: KIND_OPTIONS,
			size: "content",
			cell: (info) => kindLabel(info.row.original.kind),
		},
		{
			id: "summary",
			header: "Suggestion",
			dataType: "string",
			size: { min: 240, weight: 2 },
			measureText: false,
			accessorFn: (row) => summaryOf(row),
			cell: (info) => (
				<>
					<span class={styles.summary}>
						{summaryOf(info.row.original)}
					</span>
					<span class={styles.detail}>
						{detailOf(info.row.original)}
					</span>
				</>
			),
		},
		{
			id: "from",
			header: "From",
			dataType: "string",
			size: "content",
			accessorFn: sourceText,
			cell: (info) => <Source row={info.row.original} />,
			measureText: sourceText,
		},
		{
			id: "firstSeenAt",
			header: "First seen",
			dataType: "date",
			size: "content",
			accessorFn: (row) => row.firstSeenAt,
			cell: (info) => formatDate(info.row.original.firstSeenAt),
			measureText: (row) => formatDate(row.firstSeenAt),
		},
		...actionsColumn<Suggestion>({
			count: CHAT_ACTION_COUNT,
			cell: (info) => (
				<ChatRowActions
					row={info.row.original}
					actions={actions}
					busy={busy}
				/>
			),
		}),
	];
}
