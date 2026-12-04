export type ChatError =
	| { type: "SuggestionNotFound" }
	| { type: "SuggestionAlreadyDecided" }
	| { type: "SuggestionWrongKind" }
	| { type: "SuggestionTimesMissing" };

export const chatMessages: Record<ChatError["type"], string> = {
	SuggestionNotFound: "This suggestion no longer exists.",
	SuggestionAlreadyDecided: "Someone already decided on this suggestion.",
	SuggestionWrongKind: "This action does not fit this kind of suggestion.",
	SuggestionTimesMissing: "Set the start and end before approving.",
};
