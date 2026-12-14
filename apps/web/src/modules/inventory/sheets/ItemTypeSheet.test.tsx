// @vitest-environment happy-dom
import { ShortcutPeekProvider } from "@j-os/design-system";
import { cleanup, fireEvent, screen, waitFor } from "@solidjs/testing-library";
import { ConvexError } from "convex/values";
import { createSignal } from "solid-js";
/** The sheet's Log section is board-only, so every render here is a board. */
import { afterEach, expect, test, vi } from "vitest";

const { mockCreate, mockUpdate, mockRemove, mockUseItemsByType } = vi.hoisted(
	() => ({
		mockCreate: vi.fn(),
		mockUpdate: vi.fn().mockResolvedValue(undefined),
		mockRemove: vi.fn(),
		// Records the resolved typeId each call so tests can assert the sheet
		// asks for `undefined` (no subscription) in create mode and the real
		// id in edit mode.
		mockUseItemsByType: vi.fn(),
	})
);

const chairItems = [
	{ _id: "items:1", assetTag: "A00001" },
	{ _id: "items:2", assetTag: "A00002" },
];

afterEach(() => {
	cleanup();
	mockCreate.mockClear();
	mockUpdate.mockClear();
	mockRemove.mockClear();
	mockUseItemsByType.mockClear();
});

// A read-only description looks its links up; these tests have no backend.
vi.mock("../../../shared/links/useFlaggedLinks.ts", () => ({
	useFlaggedLinks: () => () => ({}),
}));

// The board-only view badge reads a query these tests do not serve.
vi.mock("../../../shared/views/ViewCount.tsx");

// The log has its own tests. Here it is a stub that shows the source it gets,
// so a test can read which record its Log section is on.
vi.mock("../../../shared/log/LogView.tsx", () => ({
	LogView: (props: { source: unknown }) => (
		<output data-testid="log-view">{JSON.stringify(props.source)}</output>
	),
}));

vi.mock("../data/inventoryData.ts", () => ({
	useCategories: () => ({
		data: () => [
			{
				_id: "itemCategories:furniture",
				_creationTime: 0,
				name: "Furniture",
			},
		],
	}),
	useItemTypeActions: () => ({
		create: mockCreate,
		update: mockUpdate,
		remove: mockRemove,
	}),
	useItemsByType: (typeId: () => string | undefined) => {
		const id = typeId();
		mockUseItemsByType(id);
		return {
			data: () => {
				if (id === "itemTypes:chair") return chairItems;
				return id === "itemTypes:empty" ? [] : undefined;
			},
		};
	},
}));

import type { Id } from "../../../../convex/_generated/dataModel";
import {
	sheetKeys,
	sheetSkeleton,
	tableRowKeys,
} from "../../../../test-stubs/morphKeys.tsx";
import { renderAs } from "../../../../test-stubs/renderAs.tsx";
import { flush, flushMicrotasks } from "../../../../test-stubs/uiHelpers.ts";
import { ShortcutPeekButton } from "../../../shared/ShortcutPeekButton.tsx";
import { itemTypeColumns } from "../columns/itemTypeColumns.tsx";
import type { ItemType } from "../data/inventoryData.ts";

import { ItemTypeSheet } from "./ItemTypeSheet.tsx";

const CATEGORY_ID = "itemCategories:furniture" as Id<"itemCategories">;

const chairType: ItemType = {
	_id: "itemTypes:chair" as ItemType["_id"],
	_creationTime: 0,
	name: "Chair",
	categoryId: CATEGORY_ID,
	categoryName: "Furniture",
	description: "Stackable",
};

test("new item type: Create is disabled until a name and category are set", () => {
	renderAs("board", () => <ItemTypeSheet open onOpenChange={() => {}} />);
	expect(screen.getByText("New item type")).toBeInTheDocument();
	expect(
		screen.getByRole("button", { name: /Create item type/ })
	).toBeDisabled();
});

test("editing an existing item type shows its fields and no create button", () => {
	renderAs("board", () => (
		<ItemTypeSheet open onOpenChange={() => {}} itemType={chairType} />
	));
	expect(screen.getByRole("heading", { name: "Chair" })).toBeInTheDocument();
	expect(screen.getByLabelText("Name")).toHaveValue("Chair");
	expect(screen.getByLabelText("Name")).toHaveAttribute("readonly");
	fireEvent.click(screen.getByRole("button", { name: "Unlock to edit" }));
	expect(screen.getByLabelText("Name")).not.toHaveAttribute("readonly");
	expect(screen.getByRole("combobox")).toHaveTextContent("Furniture");
	expect(
		screen.queryByRole("button", { name: /Create item type/ })
	).not.toBeInTheDocument();
});

test("an item type's category cannot be cleared", () => {
	renderAs("board", () => (
		<ItemTypeSheet open onOpenChange={() => {}} itemType={chairType} />
	));
	fireEvent.click(screen.getByRole("button", { name: "Unlock to edit" }));
	expect(screen.getByRole("combobox")).toHaveTextContent("Furniture");
	expect(screen.queryByRole("button", { name: /clear/i })).toBeNull();
});

test("blurring the name field autosaves that field only", () => {
	renderAs("board", () => (
		<ItemTypeSheet open onOpenChange={() => {}} itemType={chairType} />
	));
	const name = screen.getByLabelText("Name");
	fireEvent.input(name, { target: { value: "Armchair" } });
	expect(mockUpdate).not.toHaveBeenCalled();
	fireEvent.blur(name);
	expect(mockUpdate).toHaveBeenCalledTimes(1);
	expect(mockUpdate).toHaveBeenCalledWith({
		id: chairType._id,
		name: "Armchair",
	});
});

test("edit mode: the items accordion lists the type's items by asset tag", () => {
	renderAs("board", () => (
		<ItemTypeSheet open onOpenChange={() => {}} itemType={chairType} />
	));
	expect(mockUseItemsByType).toHaveBeenCalledWith(chairType._id);
	expect(screen.getByText("Items (2)")).toBeInTheDocument();
	expect(screen.getByText("A00001")).toBeInTheDocument();
	expect(screen.getByText("A00002")).toBeInTheDocument();
});

test("create mode: no items sublist is rendered and no type id is requested", () => {
	renderAs("board", () => <ItemTypeSheet open onOpenChange={() => {}} />);
	expect(mockUseItemsByType).toHaveBeenCalledWith(undefined);
	expect(screen.queryByText(/^Items \(/)).not.toBeInTheDocument();
	expect(screen.queryByText("A00001")).not.toBeInTheDocument();
});

// --- tri-state: create / loading / loaded --------------------------------

test("loading: shows a skeleton, not the create form or the 'New item type' title", () => {
	renderAs("board", () => (
		<ItemTypeSheet open onOpenChange={() => {}} loading />
	));
	expect(screen.queryByText("New item type")).toBeNull();
	expect(screen.queryByLabelText("Name")).toBeNull();
	expect(
		screen.queryByRole("button", { name: /Create item type/ })
	).toBeNull();
	expect(sheetSkeleton()).toBeInTheDocument();
	expect(screen.getByText("Category")).toBeInTheDocument();
});

test("loading with an item type also set (stale-during-refetch) still shows the skeleton, not the name", () => {
	renderAs("board", () => (
		<ItemTypeSheet
			open
			onOpenChange={() => {}}
			itemType={chairType}
			loading
		/>
	));
	expect(screen.queryByDisplayValue("Chair")).toBeNull();
	expect(screen.queryByRole("heading", { name: "Chair" })).toBeNull();
});

test("no item type, not loading: shows the create form and 'New item type' title", () => {
	renderAs("board", () => <ItemTypeSheet open onOpenChange={() => {}} />);
	expect(screen.getByText("New item type")).toBeInTheDocument();
	expect(screen.getByLabelText("Name")).toBeInTheDocument();
	expect(
		screen.getByRole("button", { name: /Create item type/ })
	).toBeInTheDocument();
});

test("items still loading: skeleton list and count skeleton, no '(0)' or empty copy", () => {
	renderAs("board", () => (
		<ItemTypeSheet
			open
			onOpenChange={() => {}}
			itemType={{
				...chairType,
				_id: "itemTypes:pending" as ItemType["_id"],
			}}
		/>
	));
	expect(document.querySelector("[data-skeleton-list]")).toBeInTheDocument();
	expect(screen.queryByText(/\(0\)/)).toBeNull();
	expect(screen.queryByText("No items yet")).toBeNull();
});

test("items loaded empty: shows (0) and the empty copy", () => {
	renderAs("board", () => (
		<ItemTypeSheet
			open
			onOpenChange={() => {}}
			itemType={{
				...chairType,
				_id: "itemTypes:empty" as ItemType["_id"],
			}}
		/>
	));
	expect(screen.getByText("Items (0)")).toBeInTheDocument();
	expect(screen.getByText("No items yet")).toBeInTheDocument();
	expect(document.querySelector("[data-skeleton-list]")).toBeNull();
});

test("morph: the item type's columns pair with the sheet values showing the same field", () => {
	const row = tableRowKeys(itemTypeColumns({ categories: [] }), chairType);
	expect(row.title).toBe("name");
	expect(row.cells).toEqual(["categoryName", "description"]);

	renderAs("board", () => (
		<ItemTypeSheet open onOpenChange={() => {}} itemType={chairType} />
	));
	// The name column is the row's title: it flies into the sheet title.
	expect(sheetKeys()).toEqual(["categoryName", "description"]);
});

test("the header names the item type in edit mode and says 'New item type' in create mode", () => {
	renderAs("board", () => (
		<ItemTypeSheet open onOpenChange={() => {}} itemType={chairType} />
	));
	expect(screen.getByRole("heading", { name: "Chair" })).toBeInTheDocument();
	cleanup();

	renderAs("board", () => <ItemTypeSheet open onOpenChange={() => {}} />);
	expect(
		screen.getByRole("heading", { name: "New item type" })
	).toBeInTheDocument();
});

// --- keys: E unlocks, Delete deletes ---------------------------------------

test("item type: E unlocks the fields, once; they start locked", () => {
	renderAs("board", () => (
		<ItemTypeSheet open onOpenChange={() => {}} itemType={chairType} />
	));
	const name = screen.getByLabelText("Name");
	expect(name).toHaveAttribute("readonly");
	fireEvent.keyDown(document, { key: "e" });
	expect(name).not.toHaveAttribute("readonly");
	fireEvent.keyDown(document, { key: "e" });
	expect(name).toHaveAttribute("readonly");
});

test("item type: a locked Name is not required on screen, and is required once unlocked", () => {
	renderAs("board", () => (
		<ItemTypeSheet open onOpenChange={() => {}} itemType={chairType} />
	));
	const name = screen.getByLabelText("Name");
	expect(name).not.toBeRequired();
	expect(screen.queryByText("Required")).toBeNull();
	fireEvent.keyDown(document, { key: "e" });
	expect(screen.getByLabelText("Name")).toBeRequired();
	expect(screen.getByText("Required")).toBeInTheDocument();
	fireEvent.keyDown(document, { key: "e" });
	expect(screen.queryByText("Required")).toBeNull();
});

test("item type: Delete removes the open row once; typing, a shut sheet and a create form ignore it", async () => {
	mockRemove.mockResolvedValue(undefined);
	const [open, setOpen] = createSignal(true);
	renderAs("board", () => (
		<ItemTypeSheet
			open={open()}
			onOpenChange={() => {}}
			itemType={chairType}
		/>
	));

	const input = screen.getByLabelText("Name");
	fireEvent.keyDown(input, { key: "Delete" });
	await Promise.resolve();
	expect(mockRemove).not.toHaveBeenCalled();

	fireEvent.keyDown(document, { key: "Delete" });
	await waitFor(() => {
		expect(mockRemove).toHaveBeenCalledTimes(1);
	});
	expect(mockRemove).toHaveBeenCalledWith(chairType._id);

	mockRemove.mockClear();
	setOpen(false);
	fireEvent.keyDown(document, { key: "Delete" });
	await Promise.resolve();
	expect(mockRemove).not.toHaveBeenCalled();
	cleanup();

	renderAs("board", () => <ItemTypeSheet open onOpenChange={() => {}} />);
	fireEvent.keyDown(document, { key: "Delete" });
	await Promise.resolve();
	expect(mockRemove).not.toHaveBeenCalled();
});

test("item type: the header Delete and unlock buttons name their keys in a chip while peeking", () => {
	renderAs("board", () => (
		<ShortcutPeekProvider>
			<ShortcutPeekButton />
			<ItemTypeSheet open onOpenChange={() => {}} itemType={chairType} />
		</ShortcutPeekProvider>
	));
	const remove = screen.getByRole("button", { name: "Delete item type" });
	const unlock = screen.getByRole("button", { name: "Unlock to edit" });
	expect(remove).toHaveAttribute("aria-keyshortcuts", "Delete");
	expect(unlock).toHaveAttribute("aria-keyshortcuts", "E");
	expect(remove.querySelector("kbd")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: /shortcut/i }));
	expect(remove.querySelector("kbd")).not.toBeNull();
	expect(unlock.querySelector("kbd")).not.toBeNull();
});

async function fillCreateForm(description?: string): Promise<void> {
	fireEvent.input(screen.getByLabelText("Name"), {
		target: { value: "Desk" },
	});
	if (description !== undefined)
		fireEvent.input(screen.getByLabelText("Description"), {
			target: { value: description },
		});
	fireEvent.click(screen.getByRole("combobox"));
	fireEvent.click(await screen.findByRole("option", { name: "Furniture" }));
}

test("create mode: Create sends the name, category and description, then closes the sheet", async () => {
	mockCreate.mockResolvedValue(undefined);
	const onOpenChange = vi.fn();
	renderAs("board", () => <ItemTypeSheet open onOpenChange={onOpenChange} />);
	await fillCreateForm("Height adjustable");
	const create = screen.getByRole("button", { name: /Create item type/ });
	await waitFor(() => {
		expect(create).not.toBeDisabled();
	});
	fireEvent.click(create);
	await waitFor(() => {
		expect(mockCreate).toHaveBeenCalledTimes(1);
	});
	expect(mockCreate).toHaveBeenCalledWith({
		name: "Desk",
		categoryId: CATEGORY_ID,
		description: "Height adjustable",
	});
	await waitFor(() => {
		expect(onOpenChange).toHaveBeenCalledWith(false);
	});
});

test("create mode: the description is sent as typed; the server leaves a blank one out", async () => {
	mockCreate.mockResolvedValue(undefined);
	renderAs("board", () => <ItemTypeSheet open onOpenChange={() => {}} />);
	await fillCreateForm("   ");
	const create = screen.getByRole("button", { name: /Create item type/ });
	await waitFor(() => {
		expect(create).not.toBeDisabled();
	});
	fireEvent.click(create);
	await waitFor(() => {
		expect(mockCreate).toHaveBeenCalledTimes(1);
	});
	expect(mockCreate).toHaveBeenCalledWith({
		name: "Desk",
		categoryId: CATEGORY_ID,
		description: "   ",
	});
});

test("create mode: a name and category are both needed before anything is sent", async () => {
	renderAs("board", () => <ItemTypeSheet open onOpenChange={() => {}} />);
	fireEvent.input(screen.getByLabelText("Name"), {
		target: { value: "Desk" },
	});
	const create = screen.getByRole("button", { name: /Create item type/ });
	expect(create).toBeDisabled();
	fireEvent.click(create);
	await Promise.resolve();
	expect(mockCreate).not.toHaveBeenCalled();
});

test("create mode: a refused create shows the reason and keeps the sheet open", async () => {
	mockCreate.mockRejectedValue(new Error("refused"));
	const onOpenChange = vi.fn();
	renderAs("board", () => <ItemTypeSheet open onOpenChange={onOpenChange} />);
	await fillCreateForm();
	const create = screen.getByRole("button", { name: /Create item type/ });
	await waitFor(() => {
		expect(create).not.toBeDisabled();
	});
	fireEvent.click(create);
	expect(await screen.findByText("Could not create.")).toBeInTheDocument();
	expect(onOpenChange).not.toHaveBeenCalledWith(false);
});

test("item type: typing a name sends no update until it is blurred", async () => {
	renderAs("board", () => (
		<ItemTypeSheet open onOpenChange={() => {}} itemType={chairType} />
	));
	fireEvent.input(screen.getByLabelText("Name"), {
		target: { value: "Armchair" },
	});
	await flush();
	expect(mockUpdate).not.toHaveBeenCalled();
});

test("item type: a blank name refused on blur sends nothing and says Required.", () => {
	renderAs("board", () => (
		<ItemTypeSheet open onOpenChange={() => {}} itemType={chairType} />
	));
	const name = screen.getByLabelText("Name");
	fireEvent.input(name, { target: { value: "" } });
	fireEvent.blur(name);
	expect(mockUpdate).not.toHaveBeenCalled();
	expect(screen.getByText("Required.")).toBeInTheDocument();
});

test("item type: a cleared description saves null on blur", () => {
	renderAs("board", () => (
		<ItemTypeSheet
			open
			onOpenChange={() => {}}
			itemType={{ ...chairType, description: "Oak" }}
		/>
	));
	fireEvent.keyDown(document, { key: "e" });
	const description = screen.getByLabelText("Description");
	fireEvent.input(description, { target: { value: "" } });
	fireEvent.blur(description);
	expect(mockUpdate).toHaveBeenCalledTimes(1);
	expect(mockUpdate).toHaveBeenCalledWith({
		id: chairType._id,
		description: null,
	});
});

test("item type: typing a name then closing sends one update to that type", () => {
	const onOpenChange = vi.fn();
	renderAs("board", () => (
		<ItemTypeSheet open onOpenChange={onOpenChange} itemType={chairType} />
	));
	const name = screen.getByLabelText("Name");
	name.focus();
	fireEvent.input(name, { target: { value: "Armchair" } });
	// A real click moves focus to Close first, which blurs the name field.
	const close = screen.getByRole("button", { name: "Close" });
	close.focus();
	fireEvent.click(close);
	expect(mockUpdate).toHaveBeenCalledTimes(1);
	expect(mockUpdate).toHaveBeenCalledWith({
		id: chairType._id,
		name: "Armchair",
	});
});

test("item type: switching to another type without a blur saves only the first type", async () => {
	const other: ItemType = {
		...chairType,
		_id: "itemTypes:stool" as ItemType["_id"],
		name: "Stool",
	};
	const [shown, setShown] = createSignal<ItemType | undefined>(chairType);
	renderAs("board", () => (
		<ItemTypeSheet open onOpenChange={() => {}} itemType={shown()} />
	));
	fireEvent.input(screen.getByLabelText("Name"), {
		target: { value: "Armchair" },
	});
	setShown(other);
	await flushMicrotasks();
	expect(mockUpdate).toHaveBeenCalledTimes(1);
	expect(mockUpdate).toHaveBeenCalledWith({
		id: chairType._id,
		name: "Armchair",
	});
	expect(mockUpdate).not.toHaveBeenCalledWith(
		expect.objectContaining({ id: other._id })
	);
});

test("item type: a name typed in create mode enables Create without any write", () => {
	renderAs("board", () => <ItemTypeSheet open onOpenChange={() => {}} />);
	expect(mockUpdate).not.toHaveBeenCalled();
	fireEvent.input(screen.getByLabelText("Name"), {
		target: { value: "Armchair" },
	});
	expect(mockUpdate).not.toHaveBeenCalled();
	expect(screen.queryByText("Required.")).toBeNull();
});

test("item type: a delete refused by its items says why, in edit mode", async () => {
	mockRemove.mockRejectedValueOnce(
		new ConvexError({
			code: "Conflict",
			message: "Items still use this item type.",
		})
	);
	renderAs("board", () => (
		<ItemTypeSheet open onOpenChange={() => {}} itemType={chairType} />
	));
	fireEvent.keyDown(document, { key: "Delete" });
	expect(
		await screen.findByText("Items still use this item type.")
	).toBeInTheDocument();
	expect(mockRemove).toHaveBeenCalledWith(chairType._id);
});

test("Log section: the board sees the section, and its log waits until it is opened", () => {
	renderAs("board", () => (
		<ItemTypeSheet open onOpenChange={() => {}} itemType={chairType} />
	));
	expect(screen.getByRole("button", { name: "Log" })).toBeInTheDocument();
	expect(screen.queryByTestId("log-view")).toBeNull();
});

test("Log section: a member sees no Log section", () => {
	renderAs("member", () => (
		<ItemTypeSheet open onOpenChange={() => {}} itemType={chairType} />
	));
	expect(screen.queryByRole("button", { name: "Log" })).toBeNull();
	expect(screen.queryByTestId("log-view")).toBeNull();
});
