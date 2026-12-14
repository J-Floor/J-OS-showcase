// @vitest-environment happy-dom
import { cleanup, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { PageCardRecord } from "../../../../convex/cli/heldCard.ts";
import {
	formatDateOnly,
	zonedLocalFromEpoch,
	guestChosenIso,
	isoToUtcMidnight,
	SITE_TIMEZONE,
} from "../../../../convex/lib/time.ts";
import { renderAs } from "../../../../test-stubs/renderAs.tsx";
import type { CliCard } from "../../../shared/entity/cardEntry.ts";
import { editableControls } from "../../../shared/entity/cardTesting.ts";
import { factLine } from "../../../shared/log/lifecycleCopy.ts";

import { PEOPLE_CLI_CARDS } from "./personCliCards.tsx";

vi.mock("convex-solidjs", () => ({
	useMutation: () => ({ mutateAsync: vi.fn() }),
	useQuery: () => ({ data: () => [] }),
}));

vi.mock("../data/communityData.tsx", () => ({
	useHosts: () => ({
		data: () => [
			{
				_id: "people_a",
				firstName: "Ada",
				lastName: "Example",
				name: "Ada Example",
			},
			{
				_id: "people_b",
				firstName: "Grace",
				lastName: "Example",
				name: "Grace Example",
			},
		],
		isLoading: () => false,
		error: () => {},
	}),
}));

afterEach(() => {
	cleanup();
});

const DEC_31 = Date.UTC(2026, 11, 31, 9, 0, 0);
const DEC_15 = Date.UTC(2026, 11, 15, 9, 0, 0);

/** The card a person command renders, or a failure when the command has none. */
function cardFor(command: string): CliCard {
	const card: CliCard | undefined = (
		PEOPLE_CLI_CARDS as Partial<Record<string, CliCard>>
	)[command];
	if (card === undefined) throw new Error(`no card for ${command}`);
	return card;
}

/** Renders a held record through its command's card, as the approve page does. */
function renderCard(command: string, record: PageCardRecord) {
	const Card = cardFor(command);
	return renderAs("board", () => <Card record={record} />);
}

/** The row whose label is `text`: the first match is the row's own label, and the label and its value
 *  cell share the row element. A control's hidden label (inside a change) is a later match. */
function rowOf(text: string): HTMLElement {
	const label = screen.getAllByText(text)[0];
	const row = label.closest("div")?.parentElement;
	if (row === null || row === undefined)
		throw new Error(`no row for ${text}`);
	return row;
}

/** Every editable (not read-only) input or textarea in the card. A read-only card has none. */
describe("person CLI card: only the fields a call names, read-only", () => {
	test("a record with fields [firstName] renders only that row, with no input", () => {
		const record: PageCardRecord = {
			values: { firstName: "Jonas", phone: "+1 555 0100" },
			before: {},
			names: {},
			fields: ["firstName"],
		};
		renderCard("people.update", record);
		expect(screen.getByText("Jonas")).toBeTruthy();
		expect(screen.queryByText("+1 555 0100")).toBeNull();
		expect(editableControls()).toHaveLength(0);
	});

	test("a phone row is read-only: its text shows and no editor mounts", () => {
		const record: PageCardRecord = {
			values: { phone: "+1 555 0100" },
			before: {},
			names: {},
			fields: ["phone"],
		};
		renderCard("people.update", record);
		expect(screen.getByText("+1 555 0100")).toBeTruthy();
		expect(editableControls()).toHaveLength(0);
	});
});

describe("person CLI card: profile rows read as text", () => {
	test("a held story change shows old and new as text in one row, with no control or field box", () => {
		const record: PageCardRecord = {
			values: { description: "We build tools" },
			before: { description: "We build chairs" },
			names: {},
			fields: ["description"],
		};
		const { container } = renderCard("people.update", record);
		const change = container.querySelector('[data-scope="change"]');
		expect(change?.textContent).toContain("We build chairs");
		expect(change?.textContent).toContain("We build tools");
		expect(rowOf("Description").contains(change)).toBe(true);
		expect(editableControls()).toHaveLength(0);
		expect(container.querySelector('[data-scope="field"]')).toBeNull();
		expect(container.querySelector("[role=combobox]")).toBeNull();
	});

	test("a card row with a value shows that value as text, not a field box", () => {
		const record: PageCardRecord = {
			values: { phone: "+1 555 0100" },
			before: {},
			names: {},
			fields: ["phone"],
		};
		const { container } = renderCard("people.update", record);
		expect(screen.getByText("+1 555 0100")).toBeTruthy();
		expect(container.querySelector('[data-scope="field"]')).toBeNull();
		expect(container.querySelector("[role=combobox]")).toBeNull();
	});
});

describe("person CLI card: old → new is one row", () => {
	test("an access change shows its label once, with old and new inside the value cell", () => {
		const record: PageCardRecord = {
			values: { accessUntil: DEC_15 },
			before: { accessUntil: DEC_31 },
			names: {},
			fields: ["accessUntil"],
		};
		const { container } = renderCard("guests.set-access", record);
		const change = container.querySelector('[data-scope="change"]');
		expect(change).not.toBeNull();
		// The row's own label is the only one outside the change; the rest are the controls' hidden labels.
		const labels = screen.getAllByText("Access until");
		expect(labels.filter((label) => !change?.contains(label))).toHaveLength(
			1
		);
		expect(rowOf("Access until").contains(change)).toBe(true);
		expect(change?.querySelectorAll('[data-part="before"]')).toHaveLength(
			1
		);
		expect(change?.querySelectorAll('[data-part="after"]')).toHaveLength(1);
	});
});

/** The text a host shows in one side of a change: the value element, after the side's screen-reader "Changed from" / "to". */
function hostTextOf(part: Element | null | undefined): string | undefined {
	if (part === null || part === undefined) return undefined;
	return part.lastElementChild?.textContent.trim();
}

describe("person CLI card: the host, as text, by each held id's own name", () => {
	test("a host the roster lacks shows its name from the server's names, exactly", () => {
		const record: PageCardRecord = {
			values: { hostedById: "people_c" },
			before: {},
			names: { people_c: "Carol Example" },
			fields: ["hostedById"],
		};
		renderCard("guests.set-host", record);
		expect(screen.getByText("Carol Example")).toBeTruthy();
		expect(editableControls()).toHaveLength(0);
		expect(document.querySelector("[role=combobox]")).toBeNull();
	});

	test("a guest with no host before shows a dash, then the new host's name", () => {
		const record: PageCardRecord = {
			values: { hostedById: "people_c" },
			before: { hostedById: null },
			names: { people_c: "Carol Example" },
			fields: ["hostedById"],
		};
		const { container } = renderCard("guests.set-host", record);
		const change = container.querySelector('[data-scope="change"]');
		expect(hostTextOf(change?.querySelector('[data-part="before"]'))).toBe(
			"—"
		);
		expect(hostTextOf(change?.querySelector('[data-part="after"]'))).toBe(
			"Carol Example"
		);
		expect(rowOf("Hosted by").contains(change)).toBe(true);
	});

	test("a held host shows its own name on the before side, and the new host's on the after side", () => {
		const record: PageCardRecord = {
			values: { hostedById: "people_c" },
			before: { hostedById: "people_d" },
			names: { people_c: "Carol Example", people_d: "Dan Example" },
			fields: ["hostedById"],
		};
		const { container } = renderCard("guests.set-host", record);
		const change = container.querySelector('[data-scope="change"]');
		expect(hostTextOf(change?.querySelector('[data-part="before"]'))).toBe(
			"Dan Example"
		);
		expect(hostTextOf(change?.querySelector('[data-part="after"]'))).toBe(
			"Carol Example"
		);
	});

	test("a change between two hosts shows each side's name exactly, inside the host's row", () => {
		const record: PageCardRecord = {
			values: { hostedById: "people_b" },
			before: { hostedById: "people_a" },
			names: { people_a: "Ada Example", people_b: "Grace Example" },
			fields: ["hostedById"],
		};
		const { container } = renderCard("guests.set-host", record);
		const change = container.querySelector('[data-scope="change"]');
		expect(hostTextOf(change?.querySelector('[data-part="before"]'))).toBe(
			"Ada Example"
		);
		expect(hostTextOf(change?.querySelector('[data-part="after"]'))).toBe(
			"Grace Example"
		);
		expect(rowOf("Hosted by").contains(change)).toBe(true);
	});
});

describe("person CLI card: a cleared access window", () => {
	test("shows the row, the old date, and a dash for the new value", () => {
		const record: PageCardRecord = {
			values: { accessUntil: null },
			before: { accessUntil: DEC_31 },
			names: {},
			fields: ["accessUntil"],
		};
		const { container } = renderCard("people.kick-out", record);
		const change = container.querySelector('[data-scope="change"]');
		expect(rowOf("Access until").contains(change)).toBe(true);
		const after = change?.querySelector('[data-part="after"]');
		expect(
			Array.from(after?.querySelectorAll("span") ?? []).some(
				(span) => span.textContent === "—"
			)
		).toBe(true);
		const oldDate = formatDateOnly(
			isoToUtcMidnight(guestChosenIso(undefined, DEC_31, SITE_TIMEZONE))
		);
		const before = change?.querySelector('[data-part="before"]');
		expect(
			Array.from(before?.querySelectorAll("span") ?? []).some(
				(span) => span.textContent === oldDate
			)
		).toBe(true);
	});
});

describe("person CLI card: team size and the status lines", () => {
	test("team size renders the shared row, since the board sheet has none", () => {
		const record: PageCardRecord = {
			values: { teamSize: 5 },
			before: {},
			names: {},
			fields: ["teamSize"],
		};
		renderCard("people.update", record);
		expect(rowOf("Team size")).toBeTruthy();
		expect(screen.getByText("5")).toBeTruthy();
		expect(editableControls()).toHaveLength(0);
	});

	test("a held role shows old → new in one row, with the role's copy", () => {
		const record: PageCardRecord = {
			values: { tier: "member" },
			before: { tier: "prospect" },
			names: {},
			fields: ["tier"],
		};
		const { container } = renderCard("applications.decide", record);
		const change = container.querySelector('[data-scope="change"]');
		expect(rowOf("Role").contains(change)).toBe(true);
		expect(change?.textContent).toContain("Applicant");
		expect(change?.textContent).toContain("Member");
	});

	test("the access line uses the sheet's copy and date, with a held date", () => {
		const record: PageCardRecord = {
			values: { accessUntil: DEC_15 },
			before: { accessUntil: DEC_31 },
			names: {},
			fields: ["accessUntil"],
		};
		renderCard("guests.set-access", record);
		const expected = formatDateOnly(
			isoToUtcMidnight(guestChosenIso(undefined, DEC_15, SITE_TIMEZONE))
		);
		expect(rowOf("Access until").textContent).toContain(expected);
	});

	test("the board step shows its label from BOARD_STEPS, and nothing before it", () => {
		const record: PageCardRecord = {
			values: { boardStep: "whatsapp" },
			before: { boardStep: null },
			names: {},
			fields: ["boardStep"],
		};
		renderCard("people.complete-board-step", record);
		expect(screen.getByText("Add to WhatsApp group")).toBeTruthy();
		expect(rowOf("Board to do").textContent).toContain("—");
	});
});

describe("person CLI card: the window's local day, as the sheet dates it", () => {
	test("a window ending at 00:00:01 local shows the sheet's date, not the instant's day", () => {
		// 00:00:01 on 15 Dec in the site zone (UTC+1 in December): the end-of-day-exclusive form.
		const end = Date.UTC(2026, 11, 14, 23, 0, 1);
		const local = zonedLocalFromEpoch(end, SITE_TIMEZONE);
		const record: PageCardRecord = {
			values: { accessUntil: end, accessUntilLocal: local },
			before: {
				accessUntil: DEC_31,
				accessUntilLocal: zonedLocalFromEpoch(DEC_31, SITE_TIMEZONE),
			},
			names: {},
			fields: ["accessUntil", "accessUntilLocal"],
		};
		const { container } = renderCard("guests.set-access", record);
		const sheet = factLine({ id: "access_until", at: end, local }).value;
		const bareInstant = formatDateOnly(
			isoToUtcMidnight(guestChosenIso(undefined, end, SITE_TIMEZONE))
		);
		expect(sheet).not.toBe(bareInstant);
		const after = container.querySelector(
			'[data-scope="change"] [data-part="after"]'
		);
		expect(
			Array.from(after?.querySelectorAll("span") ?? []).some(
				(span) => span.textContent === sheet
			)
		).toBe(true);
		// The local key is named in `fields` but is no row of its own.
		expect(
			container.querySelectorAll('[data-scope="change"]')
		).toHaveLength(1);
		expect(container.textContent).not.toContain("accessUntilLocal");
	});
});
