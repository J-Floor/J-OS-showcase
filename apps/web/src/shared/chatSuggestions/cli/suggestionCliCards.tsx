import { PropertyRow } from "@j-os/design-system";
import { For, Show } from "solid-js";

import type { Doc } from "../../../../convex/_generated/dataModel";
import type { PageCardRecord } from "../../../../convex/cli/heldCard.ts";
import { cliModeOf, type CliCards, valuesOf } from "../../entity/cardEntry.ts";
import { isShown } from "../../entity/cardMode.tsx";
import { ICONS } from "../../icons.ts";
import { SuggestionKindRow } from "../SuggestionKindRow.tsx";

import styles from "./SuggestionCliCards.module.scss";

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

/** The opinion an approval holds: its title and the replies the slide keeps. */
type ApprovedOpinion = {
	title: string;
	messages?: { messageId: string; text: string }[];
};

/** An approval's card: the opinion it approves, what the TV shows and what is deleted. A
 *  congrats approval holds no opinion, so the card shows nothing for it. */
function SuggestionApproveCard(props: { record: PageCardRecord }) {
	function opinion(): ApprovedOpinion | undefined {
		if (!isShown(cliModeOf<"opinion">(props.record), "opinion"))
			return undefined;
		return valuesOf<{ opinion?: ApprovedOpinion }>(props.record).opinion;
	}
	return (
		<Show when={opinion()}>
			{(approved) => (
				<>
					<PropertyRow
						icon={ICONS.description}
						label="Title on the slide"
					>
						<span>{approved().title}</span>
					</PropertyRow>
					<Show when={approved().messages}>
						{(messages) => (
							<PropertyRow
								icon={ICONS.chat}
								label="Replies on the slide"
							>
								<ol class={styles.replies}>
									<For each={messages()}>
										{(message) => (
											<li class={styles.reply}>
												{message.text}
											</li>
										)}
									</For>
								</ol>
							</PropertyRow>
						)}
					</Show>
					<p class={styles.note}>
						The slide shows on the TV for four weeks.
					</p>
					<p class={styles.note}>The replies left out are deleted.</p>
				</>
			)}
		</Show>
	);
}

export const SUGGESTION_CLI_CARDS: CliCards = {
	"suggestions.remove": SuggestionRemoveCard,
	"suggestions.approve": SuggestionApproveCard,
};
