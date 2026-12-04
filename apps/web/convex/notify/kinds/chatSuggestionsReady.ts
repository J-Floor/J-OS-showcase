import { chatUrl } from "../../emails/urls.ts";
import {
	suggestionCounts,
	type SuggestionCounts,
} from "../../lib/chat/suggestion.ts";
import { boardIds } from "../audience.ts";
import { defineKind } from "../types.ts";

function plural(count: number, noun: string): string {
	return `${String(count)} ${noun}${count === 1 ? "" : "s"}`;
}

/** "2 events, 1 congrats, 3 opinions", leaving out the kinds with none. */
function summaryLine({ event, congrats, opinion }: SuggestionCounts): string {
	return [
		event > 0 ? plural(event, "event") : "",
		congrats > 0 ? `${String(congrats)} congrats` : "",
		opinion > 0 ? plural(opinion, "opinion") : "",
	]
		.filter(Boolean)
		.join(", ");
}

/**
 * The chat bot's batch added new suggestions for the board to review. One
 * push per batch, and the same counts in the daily digest email.
 */
export const chatSuggestionsReady = defineKind({
	category: "chat",
	delivery: "digest",
	payload: suggestionCounts,
	audience: (context) => boardIds(context),
	push: ({ event, congrats, opinion }) => {
		const total = event + congrats + opinion;
		return {
			title: `${String(total)} new suggestion${total === 1 ? "" : "s"} from the chat`,
			body: summaryLine({ event, congrats, opinion }),
			url: chatUrl(),
			tag: "chat-suggestions",
		};
	},
});
