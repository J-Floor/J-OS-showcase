// @vitest-environment happy-dom
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { PageCardRecord } from "../../../../../convex/cli/heldCard.ts";

import { PERK_REQUEST_CLI_CARDS } from "./perkRequestCliCards.tsx";

// The note's links read the live link flags; this test checks the rows, so the note shows as plain text.
vi.mock("../../../../shared/links/LinkifiedText.tsx", () => ({
	LinkifiedText: (props: { text: string }) => <span>{props.text}</span>,
}));

afterEach(cleanup);

const PERK_ID = "perk_1";

function cardOf(
	command: keyof typeof PERK_REQUEST_CLI_CARDS,
	record: PageCardRecord
) {
	const Card = PERK_REQUEST_CLI_CARDS[command];
	return render(() => <Card record={record} />);
}

describe("PERK_REQUEST_CLI_CARDS", () => {
	test("a request card is text: no input, select or field box", () => {
		cardOf("perks.request", {
			values: {
				perkId: PERK_ID,
				note: "For the loft",
				status: "requested",
			},
			before: {},
			names: { [PERK_ID]: "Coworking pass" },
			fields: "all",
		});
		expect(
			document.querySelectorAll(
				"input, textarea, select, [role=combobox], [data-scope=field]"
			)
		).toHaveLength(0);
	});

	test("a request create shows the perk by its name and the note, read-only", () => {
		cardOf("perks.request", {
			values: { perkId: PERK_ID, note: "For the loft" },
			before: {},
			names: { [PERK_ID]: "Coworking pass" },
			fields: "all",
		});
		expect(screen.getByText("Coworking pass")).toBeTruthy();
		expect(screen.getByText("For the loft")).toBeTruthy();
		expect(screen.queryByText("Status")).toBeNull();
	});

	test("a request create with fields only the note shows only the note", () => {
		cardOf("perks.request", {
			values: { perkId: PERK_ID, note: "For the loft" },
			before: {},
			names: { [PERK_ID]: "Coworking pass" },
			fields: ["note"],
		});
		expect(screen.queryByText("Coworking pass")).toBeNull();
		expect(screen.getByText("For the loft")).toBeTruthy();
	});

	test("a decision shows the status it sets as old to new", () => {
		const { container } = cardOf("perks.decide", {
			values: { status: "granted" },
			before: { status: "requested" },
			names: {},
			fields: ["status"],
		});
		const change = container.querySelector('[data-scope="change"]');
		expect(change?.textContent).toContain("Requested");
		expect(change?.textContent).toContain("Granted");
	});
});
