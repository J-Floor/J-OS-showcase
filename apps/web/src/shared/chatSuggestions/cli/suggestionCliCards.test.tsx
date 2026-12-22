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

describe("suggestions.approve card", () => {
	const ApproveCard = SUGGESTION_CLI_CARDS["suggestions.approve"];

	const opinion = {
		title: "Pilot pricing",
		messages: [{ messageId: "m1", text: "Demo night on Thursday" }],
	};

	it("shows the title and the kept replies of an approved opinion", () => {
		render(() => (
			<ApproveCard
				record={recordOf({
					values: { opinion },
					fields: ["opinion"],
				})}
			/>
		));
		expect(screen.getByText("Pilot pricing")).toBeTruthy();
		expect(screen.getByText("Demo night on Thursday")).toBeTruthy();
	});

	it("says the slide stays on the TV for four weeks and the replies left out are deleted", () => {
		render(() => (
			<ApproveCard
				record={recordOf({
					values: { opinion },
					fields: ["opinion"],
				})}
			/>
		));
		expect(
			screen.getByText("The slide shows on the TV for four weeks.")
		).toBeTruthy();
		expect(
			screen.getByText("The replies left out are deleted.")
		).toBeTruthy();
	});

	it("renders nothing for a congrats approval, which holds no opinion", () => {
		render(() => (
			<ApproveCard
				record={recordOf({
					values: { congrats: { founderName: "Ada Example" } },
					fields: ["congrats"],
				})}
			/>
		));
		expect(
			screen.queryByText("The slide shows on the TV for four weeks.")
		).toBeNull();
		expect(screen.queryByText("Pilot pricing")).toBeNull();
	});

	it("renders no input: the approval is read-only", () => {
		render(() => (
			<ApproveCard
				record={recordOf({
					values: { opinion },
					fields: ["opinion"],
				})}
			/>
		));
		expect(
			document.querySelectorAll(
				"input, textarea, select, [role=combobox], [data-scope=field]"
			)
		).toHaveLength(0);
	});
});
