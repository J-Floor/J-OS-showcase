export type ChatError =
	| { type: "SuggestionNotFound" }
	| { type: "SuggestionAlreadyDecided" }
	| { type: "SuggestionWrongKind" }
	| { type: "SuggestionTimesMissing" }
	| { type: "SuggestionTitleMissing" }
	| { type: "SuggestionCongratsMissing" }
	| { type: "SuggestionTextChanged" }
	| { type: "SuggestionTooFewReplies" }
	| { type: "SuggestionSlideTooLong" }
	| { type: "SuggestionTvFull" };

export const chatMessages: Record<ChatError["type"], string> = {
	SuggestionNotFound: "This suggestion no longer exists.",
	SuggestionAlreadyDecided: "Someone already decided on this suggestion.",
	SuggestionWrongKind: "This action does not fit this kind of suggestion.",
	SuggestionTimesMissing: "Set the start and end before approving.",
	SuggestionTitleMissing: "Add a title first.",
	SuggestionCongratsMissing: "Add the founder and the quote first",
	SuggestionTextChanged: "Use the exact words. Put … where you cut.",
	SuggestionTooFewReplies: "Keep at least two messages.",
	SuggestionSlideTooLong:
		"Too long for the slide. Remove or shorten a reply.",
	SuggestionTvFull: "The TV is full. Remove a slide in Space, TV first.",
};
