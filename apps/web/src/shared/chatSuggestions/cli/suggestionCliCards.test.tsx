// @vitest-environment happy-dom
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";

import type { PageCardRecord } from "../../../../convex/cli/heldCard.ts";
import { recordOf as sharedRecordOf } from "../../entity/cardTesting.ts";

import { SUGGESTION_CLI_CARDS } from "./suggestionCliCards.tsx";

afterEach(cleanup);

const RemoveCard = SUGGESTION_CLI_CARDS["suggestions.remove"];

function recordOf(overrides: Partial<PageCardRecord>): PageCardRecord {
	return sharedRecordOf({
		values: { kind: "congrats" },
		fields: ["kind"],
		...overrides,
	});
}

describe("suggestions.remove card", () => {
	it("renders the kind row with its kind label", () => {
		render(() => <RemoveCard record={recordOf({})} />);
		expect(screen.getByText("Kind")).toBeTruthy();
		expect(screen.getByText("Congrats")).toBeTruthy();
	});

	it("shows the kind row for a record whose fields are all", () => {
		render(() => <RemoveCard record={recordOf({ fields: "all" })} />);
		expect(screen.getByText("Congrats")).toBeTruthy();
	});

	it("renders the kind as text: no input, select or field box", () => {
		render(() => <RemoveCard record={recordOf({})} />);
		expect(
			document.querySelectorAll(
				"input, textarea, select, [role=combobox], [data-scope=field]"
			)
		).toHaveLength(0);
	});

	it("renders no row when the held fields do not name the kind", () => {
		render(() => <RemoveCard record={recordOf({ fields: ["title"] })} />);
		expect(screen.queryByText("Kind")).toBeNull();
		expect(screen.queryByText("Congrats")).toBeNull();
	});

	it("renders no row when the record holds no kind (its document is gone)", () => {
		render(() => (
			<RemoveCard record={recordOf({ values: {}, fields: [] })} />
		));
		expect(screen.queryByText("Kind")).toBeNull();
	});

	it("generic mode check: renders old → new inside the change scope for a field in before", () => {
		const { container } = render(() => (
			<RemoveCard
				record={recordOf({
					before: { kind: "opinion" },
					values: { kind: "congrats" },
				})}
			/>
		));
		const change = container.querySelector('[data-scope="change"]');
		expect(change).not.toBeNull();
		expect(change?.textContent).toContain("Opinion");
		expect(change?.textContent).toContain("Congrats");
	});
});
