import { expect, it } from "vitest";

import { withMentionNames } from "./mentions.ts";

it("names mentions in every text, and never shows the number", () => {
	const suggestion = {
		confidence: 0.9,
		payload: { quote: "Ask @123456 or @654321" },
		citedMessages: [{ text: "Ask @123456 or @654321, at 18:30" }],
	};
	expect(
		withMentionNames(suggestion, (digits) =>
			digits === "123456" ? "Ada Example" : null
		)
	).toEqual({
		confidence: 0.9,
		payload: { quote: "Ask @Ada\u00a0Example or @someone" },
		citedMessages: [
			{ text: "Ask @Ada\u00a0Example or @someone, at 18:30" },
		],
	});
});
