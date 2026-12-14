// @vitest-environment happy-dom
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PageCardRecord } from "../../../../convex/cli/heldCard.ts";

// The description's links are checked by a query; no Convex client runs here.
vi.mock("../../../shared/links/useFlaggedLinks.ts", () => ({
	useFlaggedLinks: () => () => ({}),
}));

vi.mock("../../../shared/data/boardLevel.tsx", () => ({
	useBoardLevel: () => ({ data: () => [] }),
}));

import { PROJECT_CLI_CARDS } from "./projectCliCards.tsx";

afterEach(() => {
	cleanup();
});

const T0 = Date.UTC(2026, 11, 1);
const T1 = Date.UTC(2026, 11, 31);

/** The control selector a CLI card must never show. */
const CONTROL_SELECTOR =
	"input, textarea, select, button, [role='combobox'], [role='listbox'], [role='spinbutton'], [role='grid'], [data-scope='field'], [tabindex]";

function cardFor(record: PageCardRecord) {
	const Card = PROJECT_CLI_CARDS["projects.create"];
	return render(() => <Card record={record} />);
}

const FULL_CREATE: PageCardRecord = {
	values: {
		name: "Launch",
		leaderId: "person-1",
		startDate: T0,
		endDate: T1,
		description: "Opening night",
	},
	before: {},
	fields: "all",
	names: { "person-1": "Ada Lovelace" },
};

describe("projects card, create", () => {
	it("renders every row as text: name, leader, dates and description", () => {
		cardFor(FULL_CREATE);
		expect(screen.getByText("Launch")).toBeTruthy();
		expect(screen.getByText("Ada Lovelace")).toBeTruthy();
		expect(screen.getByText("01 Dec 2026")).toBeTruthy();
		expect(screen.getByText("31 Dec 2026")).toBeTruthy();
		expect(screen.getByText("Opening night")).toBeTruthy();
	});

	it("no row renders an editable control", () => {
		const { container } = cardFor(FULL_CREATE);
		expect(container.querySelectorAll(CONTROL_SELECTOR)).toHaveLength(0);
	});

	it("an empty leader and empty dates show the sheet's empty copy", () => {
		cardFor({
			values: { leaderId: null, startDate: null, endDate: null },
			before: {},
			fields: ["leaderId", "startDate", "endDate"],
			names: {},
		});
		expect(screen.getByText("No leader")).toBeTruthy();
		expect(screen.getAllByText("None")).toHaveLength(2);
	});
});

describe("projects card, fields", () => {
	it("shows only the held fields: an end-date record renders no name or leader row", () => {
		cardFor({
			values: { endDate: T1 },
			before: {},
			fields: ["endDate"],
			names: {},
		});
		expect(screen.queryByText("Launch")).toBeNull();
		expect(screen.queryByText("Ada Lovelace")).toBeNull();
		expect(screen.getAllByText("End").length).toBeGreaterThan(0);
		expect(screen.getByText("31 Dec 2026")).toBeTruthy();
	});
});

/** The leaf elements that show `text` as visible copy: a control's own label hidden by `data-hidden` is not shown. */
function visibleCopy(container: HTMLElement, text: string): number {
	return Array.from(container.querySelectorAll("*")).filter(
		(element) =>
			element.children.length === 0 &&
			element.textContent === text &&
			!element.closest("[data-hidden]")
	).length;
}

describe("projects card, label once", () => {
	it("shows the name label once above a held name change", () => {
		const { container } = cardFor({
			values: { name: "Launch" },
			before: { name: "Draft" },
			fields: ["name"],
			names: {},
		});
		expect(
			container.querySelectorAll(
				'[data-scope="change"] > [data-part="label"]'
			)
		).toHaveLength(1);
		expect(visibleCopy(container, "Name")).toBe(1);
	});

	it("shows the description label once above a held description change", () => {
		const { container } = cardFor({
			values: { description: "Opening night" },
			before: { description: "Old notes" },
			fields: ["description"],
			names: {},
		});
		expect(
			container.querySelectorAll(
				'[data-scope="change"] > [data-part="label"]'
			)
		).toHaveLength(1);
		expect(visibleCopy(container, "Description")).toBe(1);
	});
});

describe("projects card, old → new", () => {
	it("renders the changed date as text, old → new, inside the change scope", () => {
		const { container } = cardFor({
			values: { startDate: T1 },
			before: { startDate: T0 },
			fields: ["startDate"],
			names: {},
		});
		const change = container.querySelector('[data-scope="change"]');
		expect(change).not.toBeNull();
		expect(
			container.querySelectorAll('[data-scope="change"]')
		).toHaveLength(1);
		expect(
			change?.querySelector('[data-part="before"]')?.textContent
		).toContain("01 Dec 2026");
		expect(
			change?.querySelector('[data-part="after"]')?.textContent
		).toContain("31 Dec 2026");
		expect(container.querySelectorAll(CONTROL_SELECTOR)).toHaveLength(0);
	});

	it("a leader change shows both names as text", () => {
		const { container } = cardFor({
			values: { leaderId: "person-2" },
			before: { leaderId: "person-1" },
			fields: ["leaderId"],
			names: { "person-1": "Ada Lovelace", "person-2": "Grace Hopper" },
		});
		const change = container.querySelector('[data-scope="change"]');
		expect(
			change?.querySelector('[data-part="before"]')?.textContent
		).toContain("Ada Lovelace");
		expect(
			change?.querySelector('[data-part="after"]')?.textContent
		).toContain("Grace Hopper");
	});
});
