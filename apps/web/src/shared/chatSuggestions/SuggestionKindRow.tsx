import { PropertyRow } from "@j-os/design-system";
import { Show } from "solid-js";

import type { Doc } from "../../../convex/_generated/dataModel";
import {
	fixedField,
	isShown,
	ModeValue,
	type CardMode,
	modeOf,
} from "../entity/cardMode.tsx";
import { ICONS } from "../icons.ts";

import { SuggestionKindBadge } from "./SuggestionKindBadge.tsx";

type SuggestionKind = Doc<"chatSuggestions">["kind"];

/** The suggestion's kind as a labelled row, shown by the CLI suggestion card (`cli/suggestionCliCards.tsx`).
 *  `mode` is that card's `cli` mode: it hides the row unless the held fields name `kind`, and shows old → new
 *  when `before` holds a kind. Without `mode` the row is in edit mode, the default. Nothing else renders it yet. */
export function SuggestionKindRow(props: {
	kind: SuggestionKind | undefined;
	mode?: CardMode<"kind">;
}) {
	function shownKind(): SuggestionKind | undefined {
		return isShown(modeOf(props.mode), "kind") ? props.kind : undefined;
	}
	return (
		<Show when={shownKind()}>
			{(kind) => (
				<PropertyRow icon={ICONS.category} label="Kind">
					<ModeValue
						mode={modeOf(props.mode)}
						name="kind"
						field={fixedField(kind())}
					>
						{(field) => (
							<SuggestionKindBadge kind={field.value()} />
						)}
					</ModeValue>
				</PropertyRow>
			)}
		</Show>
	);
}
