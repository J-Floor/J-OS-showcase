import { EmptyState, Table } from "@j-os/design-system";
import { createMemo, createSignal, type JSX } from "solid-js";

import type { Doc } from "../../../../convex/_generated/dataModel";
import { createSuggestionReview } from "../../../shared/chatSuggestions/createSuggestionReview.ts";
import { SuggestionReviewSheet } from "../../../shared/chatSuggestions/SuggestionSheet.tsx";
import { useSuggestionActions } from "../../../shared/chatSuggestions/useSuggestionActions.ts";
import type { EntitySelection } from "../../../shared/entity/createEntitySelection.ts";
import { ICONS } from "../../../shared/icons.ts";
import { InlineError } from "../../../shared/InlineError.tsx";
import { chatColumns } from "../columns/chatColumns.tsx";

type Suggestion = Doc<"chatSuggestions">;

export type ChatSelection = EntitySelection<Suggestion>;

/** Events and congrats come newest first, then the opinions, ranked by how
 *  sure the bot is. Within a group the table keeps this order until the board
 *  sorts. */
function ranked(rows: Suggestion[]): Suggestion[] {
	return rows.toSorted((left, right) => {
		const isLeftOpinion = left.kind === "opinion";
		if (isLeftOpinion !== (right.kind === "opinion"))
			return isLeftOpinion ? 1 : -1;
		return isLeftOpinion
			? right.confidence - left.confidence
			: right.firstSeenAt - left.firstSeenAt;
	});
}

/**
 * "From the chat": what the chat bot found, for the board to review. The page
 * owns the selection (`?suggestion=`) and the query it reads rows from, so a
 * deep link can open a row before this tab has been visited.
 */
export function ChatTab(props: {
	suggestions: () => Suggestion[] | undefined;
	selection: ChatSelection;
}): JSX.Element {
	const actions = useSuggestionActions();
	const columns = chatColumns(actions);
	const rows = createMemo(() => {
		const loaded = props.suggestions();
		return loaded && ranked(loaded);
	});
	// oxlint-disable-next-line solid-reactivity -- the page's stable selection, read lazily below
	const { selection } = props;
	const [displayed, setDisplayed] = createSignal<Suggestion[]>([]);
	const review = createSuggestionReview({ displayed, selection });

	return (
		<>
			<InlineError message={actions.error()} />
			<Table.Root
				columns={columns}
				data={rows()}
				getRowId={(row) => row._id}
				groupBy="status"
				onDisplayedRowsChange={setDisplayed}
				focusableRows
				suppressFocus={selection.open()}
				onRowClick={selection.openRow}
				onRowActivate={selection.openRow}
			>
				<Table.Empty>
					<EmptyState
						icon={ICONS.chat}
						title="Nothing from the chat yet"
						description="Events, congrats and opinions the chat bot finds show up here."
					/>
				</Table.Empty>
			</Table.Root>
			<SuggestionReviewSheet selection={selection} review={review} />
		</>
	);
}
