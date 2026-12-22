import {
	CITED_MAX,
	DESCRIPTION_MAX,
	LINK_MAX,
	NAME_FIELD_MAX,
	SOURCE_KEY_MAX,
	TEXT_MAX,
	type ChatSuggestion,
	type CitedMessage,
	type EventPayload,
} from "../contract.ts";

/**
 * The longest start of `text` whose UTF-16 length is at most `max`, cut between
 * code points so an emoji is never split. Both sides cap UTF-16 length; Convex
 * also accepts code-point length.
 */
export function clip(text: string, max: number): string {
	if (text.length <= max) return text;
	let length = 0;
	const kept: string[] = [];
	for (const point of text) {
		if (length + point.length > max) break;
		kept.push(point);
		length += point.length;
	}
	return kept.join("");
}

function clipOptional(
	text: string | undefined,
	max: number
): string | undefined {
	return text === undefined ? undefined : clip(text, max);
}

function citedWithinCaps(cited: CitedMessage[]): CitedMessage[] {
	return cited.slice(-CITED_MAX).map((message) => ({
		...message,
		senderName: clip(message.senderName, NAME_FIELD_MAX),
		text: clip(message.text, TEXT_MAX),
	}));
}

function eventWithinCaps(payload: EventPayload): EventPayload {
	const { place, description, link, ...rest } = payload;
	return {
		...rest,
		name: clip(payload.name, NAME_FIELD_MAX),
		...(place !== undefined && { place: clip(place, NAME_FIELD_MAX) }),
		...(description !== undefined && {
			description: clip(description, DESCRIPTION_MAX),
		}),
		// A link over the cap is left off; the suggestion itself is still sound.
		...(link !== undefined && link.length <= LINK_MAX && { link }),
	};
}

function payloadWithinCaps(suggestion: ChatSuggestion): ChatSuggestion {
	switch (suggestion.kind) {
		case "event": {
			return {
				...suggestion,
				payload: eventWithinCaps(suggestion.payload),
			};
		}
		case "congrats": {
			const { payload } = suggestion;
			const ask = clipOptional(payload.ask, DESCRIPTION_MAX);
			return {
				...suggestion,
				payload: {
					...payload,
					founderName: clip(payload.founderName, NAME_FIELD_MAX),
					quote: clip(payload.quote, DESCRIPTION_MAX),
					...(ask !== undefined && { ask }),
				},
			};
		}
		case "opinion": {
			return {
				...suggestion,
				payload: {
					title: clip(suggestion.payload.title, NAME_FIELD_MAX),
				},
			};
		}
	}
}

/**
 * Fits every suggestion to the Convex caps: long texts are cut, only the newest
 * cited messages stay. A source key over its cap cannot be cut without changing
 * the suggestion it names, so that suggestion is left out.
 */
export function withinCaps(suggestions: ChatSuggestion[]): ChatSuggestion[] {
	return suggestions
		.filter((suggestion) => suggestion.sourceKey.length <= SOURCE_KEY_MAX)
		.map((suggestion) => ({
			...payloadWithinCaps(suggestion),
			citedMessages: citedWithinCaps(suggestion.citedMessages),
		}));
}
