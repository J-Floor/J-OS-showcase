// @vitest-environment happy-dom
import { JFloorProvider } from "@j-os/design-system";
import { cleanup, render, screen } from "@solidjs/testing-library";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, expect, test, vi } from "vitest";

import type { PageCardRecord } from "../../../../convex/cli/heldCard.ts";
import { PERK_CATEGORY_LABELS } from "../../../../convex/lib/perks.ts";
import { recordOf } from "../../../shared/entity/cardTesting.ts";

// The board roster the contact row reads. Routed by the query's name:
// Convex's `api` refs are proxies, not `===`-stable.
const BOARD = [{ _id: "people|ada", firstName: "Ada", lastName: "Lovelace" }];
vi.mock("convex-solidjs", () => ({
	useQuery: (query: FunctionReference<"query">) => ({
		data: () =>
			getFunctionName(query) === "people:listBoardLevel" ? BOARD : [],
		error: () => {},
		isLoading: () => false,
	}),
	useMutation: () => ({ mutateAsync: () => Promise.resolve({}) }),
}));

import { PERK_CLI_CARDS } from "./perkCliCards.tsx";

afterEach(cleanup);

/** A held record, with no referenced names to look up. */
function renderCard(record: PageCardRecord) {
	const Card = PERK_CLI_CARDS["perks.create"];
	render(() => (
		<JFloorProvider>
			<Card record={record} />
		</JFloorProvider>
	));
}

const CREATE = recordOf({
	values: {
		partner: "Example Cloud",
		title: "Ten percent off hosting",
		terms: "Ten percent off the first year.",
		category: "cloud",
		link: "https://example.com/offer",
		validUntil: "2026-12-31",
		contactId: "people|ada",
	},
});

/** The controls a card would show if its rows were editable. None may exist in a cli card. */
const CONTROL_SELECTOR =
	"input, textarea, select, [role=combobox], [role=textbox], [data-scope=field]";

test("a create renders all seven rows as plain text, with no control", () => {
	renderCard(CREATE);
	for (const name of ["Partner", "Perk", "Terms", "Link"]) {
		expect(screen.getAllByText(name).length).toBeGreaterThan(0);
	}
	for (const name of ["Category", "Valid until", "Contact"]) {
		expect(screen.getAllByText(name).length).toBeGreaterThan(0);
	}
	screen.getByText("Example Cloud");
	screen.getByText("Ten percent off hosting");
	screen.getByText("Ten percent off the first year.");
	screen.getByText(PERK_CATEGORY_LABELS.cloud);
	screen.getByText("Ada Lovelace");
	expect(document.querySelectorAll(CONTROL_SELECTOR)).toHaveLength(0);
	expect(screen.queryByRole("button", { name: "Open calendar" })).toBeNull();
});

test("a delete with two fields renders only those rows, as text", () => {
	const Card = PERK_CLI_CARDS["perks.delete"];
	render(() => (
		<JFloorProvider>
			<Card
				record={recordOf({
					values: {
						partner: "Example Cloud",
						validUntil: "2026-12-31",
					},
					fields: ["partner", "validUntil"],
				})}
			/>
		</JFloorProvider>
	));
	screen.getByText("Example Cloud");
	expect(screen.queryByText("Ten percent off hosting")).toBeNull();
	expect(screen.queryByText("Ten percent off the first year.")).toBeNull();
	expect(screen.queryByText(PERK_CATEGORY_LABELS.cloud)).toBeNull();
	expect(screen.getAllByText("Valid until").length).toBeGreaterThan(0);
	expect(document.querySelectorAll(CONTROL_SELECTOR)).toHaveLength(0);
});

test("a held change renders old → new inside the change scope", () => {
	renderCard(
		recordOf({
			values: { category: "software" },
			before: { category: "legal" },
			fields: ["category"],
		})
	);
	const scope = document.querySelector('[data-scope="change"]');
	expect(scope).not.toBeNull();
	const text = scope?.textContent ?? "";
	const oldAt = text.indexOf(PERK_CATEGORY_LABELS.legal);
	const newAt = text.indexOf(PERK_CATEGORY_LABELS.software);
	expect(oldAt).toBeGreaterThanOrEqual(0);
	expect(newAt).toBeGreaterThan(oldAt);
});
