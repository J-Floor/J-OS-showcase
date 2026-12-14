import type { Doc } from "../../../../convex/_generated/dataModel";
import type { PageCardRecord } from "../../../../convex/cli/heldCard.ts";
import { type CliCards, cliModeOf, valuesOf } from "../../entity/cardEntry.ts";
import { SuggestionKindRow } from "../SuggestionKindRow.tsx";

/** A removed suggestion's card: its kind row, read-only. */
function SuggestionRemoveCard(props: { record: PageCardRecord }) {
	// One cast: the record's values are the suggestion's fields the server named.
	function kind(): Partial<Doc<"chatSuggestions">>["kind"] {
		return valuesOf<Doc<"chatSuggestions">>(props.record).kind;
	}
	return (
		<SuggestionKindRow
			kind={kind()}
			mode={cliModeOf<"kind">(props.record)}
		/>
	);
}

export const SUGGESTION_CLI_CARDS: CliCards = {
	"suggestions.remove": SuggestionRemoveCard,
};
