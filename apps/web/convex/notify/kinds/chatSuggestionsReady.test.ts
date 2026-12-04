import { describe, expect, it } from "vitest";

import type { Id } from "../../_generated/dataModel";
import type { Recipient } from "../types.ts";

import { chatSuggestionsReady } from "./chatSuggestionsReady.ts";

const board: Recipient = {
	personId: "person" as Id<"people">,
	email: "b@example.org",
	firstName: "B",
	tier: "board",
	prefs: undefined,
};

describe("chatSuggestionsReady push", () => {
	it("says one new suggestion in the singular", () => {
		expect(
			chatSuggestionsReady.push(
				{ event: 0, congrats: 0, opinion: 1 },
				board
			)
		).toMatchObject({
			title: "1 new suggestion from the chat",
			body: "1 opinion",
		});
	});

	it("totals the kinds, pluralises, and leaves out zero counts", () => {
		expect(
			chatSuggestionsReady.push(
				{ event: 2, congrats: 0, opinion: 3 },
				board
			)
		).toMatchObject({
			title: "5 new suggestions from the chat",
			body: "2 events, 3 opinions",
		});
	});
});
