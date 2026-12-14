// @vitest-environment happy-dom
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PageCardRecord } from "../../../../convex/cli/heldCard.ts";
import {
	editableControls,
	recordOf as sharedRecordOf,
} from "../../../shared/entity/cardTesting.ts";

import { EVENT_CLI_CARDS } from "./eventCliCards.tsx";

// The description's links are checked by a query; no Convex client runs here.
vi.mock("../../../shared/links/useFlaggedLinks.ts", () => ({
	useFlaggedLinks: () => () => ({}),
}));

afterEach(cleanup);

const CreateCard = EVENT_CLI_CARDS["events.create"];
const UpdateCard = EVENT_CLI_CARDS["events.update"];
const ApproveCard = EVENT_CLI_CARDS["suggestions.approve-event"];

const START = "2026-12-17T18:00:00+01:00[Europe/Zurich]";
const END = "2026-12-17T20:00:00+01:00[Europe/Zurich]";

function recordOf(overrides: Partial<PageCardRecord>): PageCardRecord {
	return sharedRecordOf({
		values: {
			name: "CLI test evening",
			startsAtLocal: START,
			endsAtLocal: END,
		},
		...overrides,
	});
}

describe("event CLI cards", () => {
	it("renders every row of a create read-only", () => {
		render(() => <CreateCard record={recordOf({})} />);
		expect(screen.getAllByText("Starts").length).toBeGreaterThan(0);
		expect(screen.getAllByText("Ends").length).toBeGreaterThan(0);
		expect(screen.getAllByText("Show on TV").length).toBeGreaterThan(0);
		expect(screen.getByText("CLI test evening")).toBeInTheDocument();
		expect(screen.getAllByText("No")).toHaveLength(2);
		expect(editableControls()).toHaveLength(0);
		expect(document.querySelector('[data-scope="field"]')).toBeNull();
	});

	it("renders only the held fields, here the start alone", () => {
		render(() => (
			<UpdateCard
				record={recordOf({
					values: { startsAtLocal: START },
					fields: ["startsAtLocal"],
				})}
			/>
		));
		expect(screen.getAllByText("Starts").length).toBeGreaterThan(0);
		expect(screen.queryAllByText("Ends")).toHaveLength(0);
		expect(screen.queryAllByText("Name")).toHaveLength(0);
		expect(screen.queryAllByText("Show on TV")).toHaveLength(0);
		expect(editableControls()).toHaveLength(0);
	});

	it("shows old → new for a field the record holds a before value for", () => {
		render(() => (
			<UpdateCard
				record={recordOf({
					values: { name: "Open Studio" },
					before: { name: "Open House" },
					fields: ["name"],
				})}
			/>
		));
		const change = document.querySelector<HTMLElement>(
			'[data-scope="change"]'
		);
		expect(change).not.toBeNull();
		expect(change?.textContent).toContain("Open House");
		expect(change?.textContent).toContain("Open Studio");
		expect(change?.querySelector("input")).toBeNull();
		expect(screen.getAllByText("Name")).toHaveLength(1);
		expect(editableControls()).toHaveLength(0);
	});

	it("renders an approve-event record: the passed event fields, read-only, with no before", () => {
		render(() => (
			<ApproveCard
				record={recordOf({
					values: {
						name: "Board dinner",
						startsAtLocal: START,
						endsAtLocal: END,
						description: "Bring a dish",
					},
					before: {},
					fields: [
						"name",
						"startsAtLocal",
						"endsAtLocal",
						"description",
					],
				})}
			/>
		));
		expect(screen.getByText("Board dinner")).toBeInTheDocument();
		expect(screen.getByText("Bring a dish")).toBeInTheDocument();
		expect(screen.getAllByText("Starts").length).toBeGreaterThan(0);
		expect(document.querySelector('[data-scope="change"]')).toBeNull();
		expect(editableControls()).toHaveLength(0);
		expect(document.querySelector('[data-scope="field"]')).toBeNull();
	});

	it("renders a date as text with no date picker trigger", () => {
		render(() => (
			<CreateCard record={recordOf({ fields: ["startsAtLocal"] })} />
		));
		expect(screen.getAllByText("Starts").length).toBeGreaterThan(0);
		expect(document.querySelector('[data-scope="date-picker"]')).toBeNull();
		expect(document.querySelector('[role="combobox"]')).toBeNull();
		expect(editableControls()).toHaveLength(0);
	});
});
