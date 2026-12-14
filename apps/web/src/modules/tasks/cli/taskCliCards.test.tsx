// @vitest-environment happy-dom
import { cleanup, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { PageCardRecord } from "../../../../convex/cli/heldCard.ts";
import { renderAs } from "../../../../test-stubs/renderAs.tsx";
import type { CliCard } from "../../../shared/entity/cardEntry.ts";

import { TASK_CLI_CARDS } from "./taskCliCards.tsx";

afterEach(() => {
	cleanup();
});

vi.mock("convex-solidjs", () => ({
	useMutation: () => ({ mutate: vi.fn() }),
	useQuery: () => ({ data: () => [] }),
}));

vi.mock("../../../shared/data/boardLevel.tsx", () => ({
	useBoardLevel: () => ({ data: () => [] }),
}));

vi.mock("../data/tasksData.tsx", async (importOriginal) => ({
	...(await importOriginal<typeof import("../data/tasksData.tsx")>()),
	useProjects: () => ({ data: () => [] }),
}));

const T0 = Date.UTC(2026, 11, 31, 9, 0, 0);

/** The card a task command renders, or a failure when the command has none. */
function cardFor(command: keyof typeof TASK_CLI_CARDS): CliCard {
	return TASK_CLI_CARDS[command];
}

/** Renders a held record through its command's card, as the approve page does. */
function renderCard(command: string, record: PageCardRecord) {
	const Card = cardFor(command);
	return renderAs("board", () => <Card record={record} />);
}

/** Every control a card could show as editable: none may be in a CLI card. */
const CONTROL_SELECTOR =
	"input, textarea, select, button, [role='combobox'], [role='listbox'], [role='spinbutton'], [role='grid'], [data-scope='field'], [tabindex]";

describe("task CLI card: a create shows every field as plain text", () => {
	const record: PageCardRecord = {
		values: {
			title: "Check the fire extinguishers",
			status: "backlog",
			assigneeIds: ["person-ada"],
			projectId: null,
			dueDate: T0,
			description: "Check the gauge.",
		},
		before: {},
		names: { "person-ada": "Ada Lovelace" },
		fields: "all",
	};

	test("renders every row's value as text", () => {
		renderCard("tasks.create", record);
		expect(screen.getByText("Check the fire extinguishers")).toBeTruthy();
		expect(screen.getByText("Backlog")).toBeTruthy();
		expect(screen.getByText("Ada Lovelace")).toBeTruthy();
		expect(screen.getByText("No project")).toBeTruthy();
		expect(screen.getByText("31 Dec 2026")).toBeTruthy();
		expect(screen.getByText("Check the gauge.")).toBeTruthy();
		expect(screen.getAllByText("Status").length).toBeGreaterThan(0);
		expect(screen.getAllByText("Assignees").length).toBeGreaterThan(0);
		expect(screen.getAllByText("Project").length).toBeGreaterThan(0);
		expect(screen.getAllByText("Due date").length).toBeGreaterThan(0);
		expect(screen.getAllByText("Description").length).toBeGreaterThan(0);
	});

	test("no row renders an editable control or a field box", () => {
		const { container } = renderCard("tasks.create", record);
		expect(container.querySelectorAll(CONTROL_SELECTOR)).toHaveLength(0);
	});

	test("an assignee missing from the roster shows the name the record carries", () => {
		renderCard("tasks.create", {
			...record,
			values: { ...record.values, assigneeIds: ["person-grace"] },
			names: { "person-grace": "Grace Hopper" },
		});
		expect(screen.getByText("Grace Hopper")).toBeTruthy();
	});
});

describe("task CLI card: a record shows only the fields its call names", () => {
	test("a due-date-only record renders the due date row and no other row", () => {
		renderCard("tasks.remove", {
			values: { dueDate: T0 },
			before: {},
			names: {},
			fields: ["dueDate"],
		});
		expect(screen.getAllByText("Due date").length).toBeGreaterThan(0);
		expect(screen.getByText("31 Dec 2026")).toBeTruthy();
		expect(screen.queryByText("Status")).toBeNull();
		expect(screen.queryByText("Assignees")).toBeNull();
		expect(screen.queryByText("Project")).toBeNull();
		expect(screen.queryByText("Description")).toBeNull();
		expect(screen.queryByText("Title")).toBeNull();
	});
});

describe("task CLI card: a changed field shows old → new as text", () => {
	test("the title renders its before and after as text inside the change scope", () => {
		const { container } = renderCard("tasks.update", {
			values: { title: "Sort the loft" },
			before: { title: "Sort the storage room" },
			names: {},
			fields: ["title"],
		});
		const change = container.querySelector('[data-scope="change"]');
		expect(change).not.toBeNull();
		expect(
			change?.querySelector('[data-part="before"]')?.textContent
		).toContain("Sort the storage room");
		expect(
			change?.querySelector('[data-part="after"]')?.textContent
		).toContain("Sort the loft");
		expect(container.querySelectorAll(CONTROL_SELECTOR)).toHaveLength(0);
	});

	test("the title's label shows once above the change, and no Required marker", () => {
		const { container } = renderCard("tasks.update", {
			values: { title: "Sort the loft" },
			before: { title: "Sort the storage room" },
			names: {},
			fields: ["title"],
		});
		const change = container.querySelector('[data-scope="change"]');
		// The sides' own labels are hidden; the change's label is the one shown.
		const labels =
			change?.querySelectorAll(
				'[data-part="label"]:not([data-hidden])'
			) ?? [];
		expect(labels).toHaveLength(1);
		expect(labels[0]?.textContent).toBe("Title");
		expect(change?.textContent).not.toContain("Required");
	});

	test("the description's label shows once above the change", () => {
		const { container } = renderCard("tasks.update", {
			values: { description: "Check the gauge." },
			before: { description: "Check the dial." },
			names: {},
			fields: ["description"],
		});
		const change = container.querySelector('[data-scope="change"]');
		const labels =
			change?.querySelectorAll(
				'[data-part="label"]:not([data-hidden])'
			) ?? [];
		expect(labels).toHaveLength(1);
		expect(labels[0]?.textContent).toBe("Description");
		expect(change?.textContent).not.toContain("Required");
	});
});
