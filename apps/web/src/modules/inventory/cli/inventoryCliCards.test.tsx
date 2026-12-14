// @vitest-environment happy-dom
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { PageCardRecord } from "../../../../convex/cli/heldCard.ts";
import { recordOf as sharedRecordOf } from "../../../shared/entity/cardTesting.ts";

import { INVENTORY_CLI_CARDS } from "./inventoryCliCards.tsx";

const { data } = vi.hoisted(() => ({
	data: { types: [] as unknown[], categories: [] as unknown[] },
}));

vi.mock("../data/inventoryData.ts", () => ({
	useItemTypes: () => ({ data: () => data.types }),
	useCategories: () => ({ data: () => data.categories }),
}));

// A read-only description looks its links up; these tests have no backend.
vi.mock("../../../shared/links/useFlaggedLinks.ts", () => ({
	useFlaggedLinks: () => () => ({}),
}));

vi.mock("convex-solidjs", () => ({
	useMutation: () => ({ mutate: vi.fn().mockResolvedValue(undefined) }),
	useQuery: () => ({ data: () => {} }),
}));

const CHAIR = "type-chair" as Id<"itemTypes">;
const LAMP = "type-lamp" as Id<"itemTypes">;
const FURNITURE = "cat-furniture" as Id<"itemCategories">;
const KITCHEN = "cat-kitchen" as Id<"itemCategories">;

afterEach(() => {
	cleanup();
	data.types = [];
	data.categories = [];
});

function seedRosters(): void {
	data.types = [
		{ _id: CHAIR, name: "Chair", categoryName: "Furniture" },
		{ _id: LAMP, name: "Lamp", categoryName: "Lighting" },
	];
	data.categories = [
		{ _id: FURNITURE, name: "Furniture" },
		{ _id: KITCHEN, name: "Kitchen" },
	];
}

/** The visible row labels with this text. A picker's own label is hidden (`data-hidden`), so it is not one. */
function visibleLabels(text: string): HTMLElement[] {
	return screen
		.queryAllByText(text)
		.filter((element) => !element.hasAttribute("data-hidden"));
}

function recordOf(
	values: Record<string, unknown>,
	fields: "all" | readonly string[],
	before: Record<string, unknown> = {}
): PageCardRecord {
	return sharedRecordOf({
		values: values as PageCardRecord["values"],
		before: before as PageCardRecord["before"],
		fields,
	});
}

describe("inventory.remove-item card", () => {
	it("a card with every field shows each row as text, with no control", () => {
		seedRosters();
		const Card = INVENTORY_CLI_CARDS["inventory.remove-item"];
		const { container } = render(() => (
			<Card
				record={recordOf(
					{ assetTag: "JF-0001", typeId: CHAIR, description: "Blue" },
					"all"
				)}
			/>
		));
		expect(screen.getByText("JF-0001")).toBeInTheDocument();
		expect(screen.getByText("Chair · Furniture")).toBeInTheDocument();
		expect(screen.getByText("Blue")).toBeInTheDocument();
		expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
		expect(container.querySelector("input, textarea, select")).toBeNull();
	});

	it("a remove card shows only its type row", () => {
		seedRosters();
		const Card = INVENTORY_CLI_CARDS["inventory.remove-item"];
		render(() => (
			<Card
				record={recordOf(
					{ assetTag: "JF-0001", typeId: CHAIR, description: "Blue" },
					["typeId"]
				)}
			/>
		));
		expect(screen.getByText("Chair · Furniture")).toBeInTheDocument();
		expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
		expect(screen.queryByText("JF-0001")).not.toBeInTheDocument();
		expect(screen.queryByText("Blue")).not.toBeInTheDocument();
	});
	it("a held type change shows the Type label once, outside the change scope", () => {
		seedRosters();
		const Card = INVENTORY_CLI_CARDS["inventory.remove-item"];
		const { container } = render(() => (
			<Card
				record={recordOf({ typeId: CHAIR }, ["typeId"], {
					typeId: LAMP,
				})}
			/>
		));
		const change = container.querySelector('[data-scope="change"]');
		expect(change).not.toBeNull();
		expect(change!.textContent).toContain("Lamp");
		expect(change!.textContent).toContain("Chair");
		expect(visibleLabels("Type")).toHaveLength(1);
		expect(
			visibleLabels("Type").every((element) => !change!.contains(element))
		).toBe(true);
	});
	it("a held type the roster does not list shows the name the server sent", () => {
		data.types = [];
		const Card = INVENTORY_CLI_CARDS["inventory.remove-item"];
		render(() => (
			<Card
				record={{
					...recordOf({ typeId: CHAIR }, ["typeId"]),
					names: { [CHAIR]: "Chair" },
				}}
			/>
		));
		expect(screen.getByText("Chair")).toBeInTheDocument();
		expect(screen.queryByText("Choose a type")).not.toBeInTheDocument();
	});
});

describe("inventory.remove-item-type card", () => {
	it("a remove card shows only its category row, as text", () => {
		seedRosters();
		const Card = INVENTORY_CLI_CARDS["inventory.remove-item-type"];
		render(() => (
			<Card
				record={recordOf(
					{
						name: "Chair",
						categoryId: FURNITURE,
						description: "Seats",
					},
					["categoryId"]
				)}
			/>
		));
		expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
		expect(screen.queryByText("Seats")).not.toBeInTheDocument();
		expect(screen.getByText("Furniture")).toBeInTheDocument();
		expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
	});

	it("a held change shows old and new category inside the change scope", () => {
		seedRosters();
		const Card = INVENTORY_CLI_CARDS["inventory.remove-item-type"];
		const { container } = render(() => (
			<Card
				record={recordOf({ categoryId: KITCHEN }, ["categoryId"], {
					categoryId: FURNITURE,
				})}
			/>
		));
		const change = container.querySelector('[data-scope="change"]');
		expect(change).not.toBeNull();
		expect(change!.textContent).toContain("Furniture");
		expect(change!.textContent).toContain("Kitchen");
		expect(visibleLabels("Category")).toHaveLength(1);
		expect(
			visibleLabels("Category").every(
				(element) => !change!.contains(element)
			)
		).toBe(true);
	});
	it("a held category the roster does not list shows the name the server sent", () => {
		data.categories = [];
		const Card = INVENTORY_CLI_CARDS["inventory.remove-item-type"];
		render(() => (
			<Card
				record={{
					...recordOf({ categoryId: FURNITURE }, ["categoryId"]),
					names: { [FURNITURE]: "Furniture" },
				}}
			/>
		));
		expect(screen.getByText("Furniture")).toBeInTheDocument();
	});
});

describe("inventory.remove-category card", () => {
	it("a remove card shows only its name, as text", () => {
		seedRosters();
		const Card = INVENTORY_CLI_CARDS["inventory.remove-category"];
		render(() => (
			<Card
				record={recordOf(
					{ name: "Furniture", description: "Chairs and tables" },
					["name"]
				)}
			/>
		));
		expect(screen.getByText("Name")).toBeInTheDocument();
		expect(screen.getByText("Furniture")).toBeInTheDocument();
		expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
		expect(screen.queryByText("Chairs and tables")).not.toBeInTheDocument();
	});

	it("a card with every field shows the name read-only", () => {
		seedRosters();
		const Card = INVENTORY_CLI_CARDS["inventory.remove-category"];
		render(() => (
			<Card
				record={recordOf(
					{ name: "Kitchen", description: "Pots" },
					"all"
				)}
			/>
		));
		expect(screen.getByText("Kitchen")).toBeInTheDocument();
		expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
		expect(screen.getByText("Pots")).toBeInTheDocument();
	});
});
