// @vitest-environment happy-dom
import { ShortcutPeekProvider } from "@j-os/design-system";
import {
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@solidjs/testing-library";
import { createSignal } from "solid-js";
/** The sheet's Log section is board-only, so every render here is a board. */
import { afterEach, expect, test, vi } from "vitest";

const { mockCreate, mockUpdate, mockRemove, mockUseItems, mockTagRuns } =
	vi.hoisted(() => ({
		mockTagRuns: vi.fn(),
		mockUseItems: vi.fn(),
		mockCreate: vi.fn(),
		mockUpdate: vi.fn().mockResolvedValue(undefined),
		mockRemove: vi.fn(),
	}));

afterEach(() => {
	cleanup();
	setData([], []);
	mockCreate.mockClear();
	mockUpdate.mockClear();
	mockRemove.mockClear();
	mockUseItems.mockClear();
});

// Counts how many times the create form builds its asset tag input: a JSX prop read twice builds it twice.
vi.mock("./AssetTagInput.tsx", async (importOriginal) => {
	const original =
		await importOriginal<typeof import("./AssetTagInput.tsx")>();
	return {
		...original,
		AssetTagInput: (
			props: Parameters<typeof original.AssetTagInput>[0]
		) => {
			mockTagRuns();
			return original.AssetTagInput(props);
		},
	};
});

// A read-only description looks its links up; these tests have no backend.
vi.mock("../../../shared/links/useFlaggedLinks.ts", () => ({
	useFlaggedLinks: () => () => ({}),
}));

// The board-only view badge reads a query these tests do not serve; the
// stand-in shows which key the sheet counts views under.
vi.mock("../../../shared/log/LogView.tsx", () => ({
	LogView: (props: { source: unknown }) => (
		<output data-testid="log-view">{JSON.stringify(props.source)}</output>
	),
}));

vi.mock("../../../shared/views/ViewCount.tsx", () => ({
	ViewCount: (props: { viewKey: string }) => (
		<span data-testid="views" data-key={props.viewKey} />
	),
}));

vi.mock("convex-solidjs", () => ({
	useMutation: () => ({ mutate: vi.fn().mockResolvedValue(undefined) }),
	useQuery: () => ({ data: () => {} }),
}));

const { data, setData } = vi.hoisted(() => {
	const state = { types: [] as unknown[], items: [] as unknown[] };
	return {
		data: state,
		setData: (types: unknown[], items: unknown[]) => {
			state.types = types;
			state.items = items;
		},
	};
});

vi.mock("../data/inventoryData.ts", () => ({
	useItemTypes: () => ({ data: () => data.types }),
	useItems: () => {
		mockUseItems();
		return { data: () => data.items };
	},
	useItemActions: () => ({
		create: mockCreate,
		update: mockUpdate,
		remove: mockRemove,
	}),
}));

import type { Id } from "../../../../convex/_generated/dataModel";
import { askToDiscard } from "../../../../test-stubs/askToDiscard.ts";
import {
	keyedIn,
	sheetKeys,
	sheetSkeleton,
	tableRowKeys,
	titleAround,
	titleKeyOf,
} from "../../../../test-stubs/morphKeys.tsx";
import { renderAs } from "../../../../test-stubs/renderAs.tsx";
import { flush } from "../../../../test-stubs/uiHelpers.ts";
import { ShortcutPeekButton } from "../../../shared/ShortcutPeekButton.tsx";
import { itemColumns } from "../columns/itemColumns.tsx";
import type { Item, ItemType } from "../data/inventoryData.ts";

import { ItemSheet } from "./ItemSheet.tsx";

const TYPE_CHAIR = "itemTypes:chair" as Id<"itemTypes">;
const CATEGORY = "itemCategories:furniture" as Id<"itemCategories">;

const chairType: ItemType = {
	_id: TYPE_CHAIR,
	_creationTime: 0,
	name: "Chair",
	categoryId: CATEGORY,
	categoryName: "Furniture",
};

const chair: Item = {
	_id: "items:chair" as Item["_id"],
	_creationTime: 0,
	assetTag: "A00001",
	typeId: TYPE_CHAIR,
	typeName: "Chair",
	categoryId: CATEGORY,
	categoryName: "Furniture",
	description: "Meeting room",
};

test("new item with initialAssetTag shows that tag in the field", () => {
	setData([], []);
	renderAs("board", () => (
		<ItemSheet open onOpenChange={() => {}} initialAssetTag="A00001" />
	));
	expect(screen.getByLabelText("Asset tag letter")).toHaveValue("A");
	expect(screen.getByLabelText("Asset tag number")).toHaveValue("00001");
	expect(screen.getByText("New item")).toBeInTheDocument();
});

test("a new item creates its asset tag input once", () => {
	setData([], []);
	mockTagRuns.mockClear();
	renderAs("board", () => (
		<ItemSheet open onOpenChange={() => {}} initialAssetTag="A00001" />
	));
	expect(screen.getAllByLabelText("Asset tag letter")).toHaveLength(1);
	expect(mockTagRuns).toHaveBeenCalledTimes(1);
});

test("a scanned tag is where the new item starts: Escape closes without asking", async () => {
	const onOpenChange = vi.fn();
	setData([], []);
	renderAs("board", () => (
		<ItemSheet open onOpenChange={onOpenChange} initialAssetTag="A00001" />
	));
	const sheet = screen.getByRole("dialog", { name: "New item" });
	await waitFor(() => {
		fireEvent.keyDown(sheet, { key: "Escape" });
		expect(onOpenChange).toHaveBeenCalledWith(false);
	});
	expect(
		screen.queryByRole("dialog", { name: "Discard new item?" })
	).toBeNull();
});

test("a new item with a typed description asks before Escape throws it away", async () => {
	const onOpenChange = vi.fn();
	setData([], []);
	renderAs("board", () => (
		<ItemSheet open onOpenChange={onOpenChange} initialAssetTag="A00001" />
	));
	fireEvent.input(screen.getByLabelText("Description"), {
		target: { value: "Meeting room" },
	});
	const sheet = screen.getByRole("dialog", { name: "New item" });
	await askToDiscard(sheet, "Discard new item?");
	expect(onOpenChange).not.toHaveBeenCalled();
});

test("copy from item is offered on a new item, not when editing", () => {
	setData([], []);
	renderAs("board", () => <ItemSheet open onOpenChange={() => {}} />);
	const copy = screen.getByRole("button", { name: /Copy from item/ });
	expect(copy).toBeDisabled();
	cleanup();

	setData([chairType], [chair]);
	renderAs("board", () => (
		<ItemSheet open onOpenChange={() => {}} item={chair} />
	));
	expect(
		screen.queryByRole("button", { name: /Copy from item/ })
	).not.toBeInTheDocument();
});

test("only the create form reads the whole items list", () => {
	setData([chairType], [chair]);
	renderAs("board", () => (
		<ItemSheet open onOpenChange={() => {}} item={chair} />
	));
	expect(mockUseItems).not.toHaveBeenCalled();
	cleanup();
	renderAs("board", () => <ItemSheet open onOpenChange={() => {}} />);
	expect(mockUseItems).toHaveBeenCalled();
});

test("picking a source copies type and description and leaves the asset tag", async () => {
	setData([chairType], [chair]);
	renderAs("board", () => (
		<ItemSheet open onOpenChange={() => {}} initialAssetTag="Z00099" />
	));
	fireEvent.click(screen.getByRole("button", { name: /Copy from item/ }));
	fireEvent.click(
		await screen.findByRole("button", { name: "A00001 Chair" })
	);
	expect(screen.getByLabelText("Asset tag letter")).toHaveValue("Z");
	expect(screen.getByLabelText("Asset tag number")).toHaveValue("00099");
	expect(screen.getByLabelText("Description")).toHaveValue("Meeting room");
	expect(screen.getByRole("combobox")).toHaveTextContent("Chair · Furniture");
	expect(
		screen.getByRole("button", { name: /Create item/ })
	).not.toBeDisabled();
});

test("a chosen type cannot be cleared: the sheet always has one to save", async () => {
	setData([chairType], [chair]);
	renderAs("board", () => <ItemSheet open onOpenChange={() => {}} />);
	fireEvent.click(screen.getByRole("button", { name: /Copy from item/ }));
	fireEvent.click(
		await screen.findByRole("button", { name: "A00001 Chair" })
	);
	expect(screen.getByRole("combobox")).toHaveTextContent("Chair · Furniture");
	expect(screen.queryByRole("button", { name: /clear/i })).toBeNull();
});

test("blurring the description field autosaves that field only", () => {
	setData([chairType], [chair]);
	renderAs("board", () => (
		<ItemSheet open onOpenChange={() => {}} item={chair} />
	));
	// The description is read-only text until the sheet is unlocked.
	fireEvent.keyDown(document, { key: "e" });
	const description = screen.getByLabelText("Description");
	fireEvent.input(description, {
		target: { value: "Storage room" },
	});
	expect(mockUpdate).not.toHaveBeenCalled();
	fireEvent.blur(description);
	expect(mockUpdate).toHaveBeenCalledTimes(1);
	expect(mockUpdate).toHaveBeenCalledWith({
		id: chair._id,
		description: "Storage room",
	});
});

test("asset tag is read-only in edit mode and editing another field autosaves without closing", () => {
	const onOpenChange = vi.fn();
	setData([chairType], [chair]);
	renderAs("board", () => (
		<ItemSheet open onOpenChange={onOpenChange} item={chair} />
	));

	// In edit mode the asset tag is read-only text, not an editable input: the
	// tag is the slug, and autosaving it on blur would change the slug out from
	// under `selected()` and slam the sheet shut mid-edit.
	expect(screen.queryByRole("group", { name: "Asset tag" })).toBeNull();
	// Shown twice: the sheet title, and the read-only tag row.
	expect(
		within(screen.getByRole("dialog")).getAllByText("A00001")
	).toHaveLength(2);

	// Editing another field still autosaves that field only...
	// The description is read-only text until the sheet is unlocked.
	fireEvent.keyDown(document, { key: "e" });
	const description = screen.getByLabelText("Description");
	fireEvent.input(description, { target: { value: "Storage room" } });
	fireEvent.blur(description);
	expect(mockUpdate).toHaveBeenCalledTimes(1);
	expect(mockUpdate).toHaveBeenCalledWith({
		id: chair._id,
		description: "Storage room",
	});
	// ...and the sheet is never asked to close.
	expect(onOpenChange).not.toHaveBeenCalledWith(false);
});

test("copying details does not invent an asset tag", async () => {
	setData([chairType], [chair]);
	renderAs("board", () => <ItemSheet open onOpenChange={() => {}} />);
	fireEvent.click(screen.getByRole("button", { name: /Copy from item/ }));
	fireEvent.click(
		await screen.findByRole("button", { name: "A00001 Chair" })
	);
	expect(screen.getByLabelText("Asset tag letter")).toHaveValue("");
	expect(screen.getByLabelText("Asset tag number")).toHaveValue("");
	expect(screen.getByRole("button", { name: /Create item/ })).toBeDisabled();
});

// --- tri-state: create / loading / loaded --------------------------------

test("loading: shows the skeleton (shaped like the loaded fields), not the create form or the 'New item' title", () => {
	setData([], []);
	renderAs("board", () => <ItemSheet open onOpenChange={() => {}} loading />);
	expect(screen.queryByText("New item")).toBeNull();
	expect(screen.queryByRole("group", { name: "Asset tag" })).toBeNull();
	expect(screen.queryByRole("button", { name: /Create item/ })).toBeNull();
	expect(sheetSkeleton()).toBeInTheDocument();
	expect(screen.getByText("Type")).toBeInTheDocument();
});

test("loading with an item also set (stale-during-refetch) still shows the skeleton, not the asset tag", () => {
	setData([chairType], []);
	renderAs("board", () => (
		<ItemSheet open onOpenChange={() => {}} item={chair} loading />
	));
	expect(screen.queryByText("A00001")).toBeNull();
	expect(screen.queryByText("Item")).toBeNull();
});

test("no item, not loading: shows the create form and 'New item' title", () => {
	setData([chairType], []);
	renderAs("board", () => <ItemSheet open onOpenChange={() => {}} />);
	expect(screen.getByText("New item")).toBeInTheDocument();
	expect(
		screen.getByRole("group", { name: "Asset tag" })
	).toBeInTheDocument();
	expect(
		screen.getByRole("button", { name: /Create item/ })
	).toBeInTheDocument();
});

test("an invalid asset tag keeps Create disabled even with a type chosen", async () => {
	setData([chairType], [chair]);
	renderAs("board", () => (
		<ItemSheet open onOpenChange={() => {}} initialAssetTag="not-a-tag" />
	));
	fireEvent.click(screen.getByRole("button", { name: /Copy from item/ }));
	fireEvent.click(
		await screen.findByRole("button", { name: "A00001 Chair" })
	);
	expect(screen.getByRole("combobox")).toHaveTextContent("Chair · Furniture");
	expect(screen.getByRole("button", { name: /Create item/ })).toBeDisabled();
});

test("pasting a full tag with a type chosen enables Create", async () => {
	setData([chairType], [chair]);
	renderAs("board", () => <ItemSheet open onOpenChange={() => {}} />);
	fireEvent.click(screen.getByRole("button", { name: /Copy from item/ }));
	fireEvent.click(
		await screen.findByRole("button", { name: "A00001 Chair" })
	);
	expect(screen.getByRole("button", { name: /Create item/ })).toBeDisabled();
	fireEvent.paste(screen.getByLabelText("Asset tag letter"), {
		clipboardData: { getData: () => "a00012" },
	});
	expect(
		screen.getByRole("button", { name: /Create item/ })
	).not.toBeDisabled();
});

test("an incomplete asset tag says what to enter once the group is left", () => {
	setData([chairType], []);
	renderAs("board", () => <ItemSheet open onOpenChange={() => {}} />);
	const letter = screen.getByLabelText("Asset tag letter");
	const number = screen.getByLabelText("Asset tag number");
	fireEvent.input(letter, { target: { value: "a" } });
	fireEvent.input(number, { target: { value: "12" } });
	expect(screen.queryByText("Enter one letter and five digits.")).toBeNull();

	fireEvent.focusOut(number, { relatedTarget: document.body });
	expect(
		screen.getByText("Enter one letter and five digits.")
	).toBeInTheDocument();
	expect(number).toHaveAttribute("aria-invalid", "true");

	fireEvent.input(number, { target: { value: "12345" } });
	expect(screen.queryByText("Enter one letter and five digits.")).toBeNull();
	expect(
		screen.getByText("One letter and five digits, e.g. A00000")
	).toBeInTheDocument();
});

test("an empty asset tag shows the hint, not an error, after leaving the group", () => {
	setData([chairType], []);
	renderAs("board", () => <ItemSheet open onOpenChange={() => {}} />);
	fireEvent.focusOut(screen.getByLabelText("Asset tag letter"), {
		relatedTarget: document.body,
	});
	expect(screen.queryByText("Enter one letter and five digits.")).toBeNull();
});

test("morph: the item's columns pair with the sheet values showing the same field", () => {
	const row = tableRowKeys(
		itemColumns({ types: [], categories: [], canManage: true }),
		chair
	);
	expect(row.title).toBe("assetTag");
	expect(row.cells).toEqual(["typeName", "categoryName", "description"]);

	setData([chairType], [chair]);
	renderAs("board", () => (
		<ItemSheet open onOpenChange={() => {}} item={chair} />
	));
	// The asset tag column is the row's title: it flies into the sheet title
	// (the asset tag), so the body's tag row carries no key of its own; the
	// category has no row either (it follows the type).
	expect(sheetKeys()).toEqual(["typeName", "description"]);
	const title = titleAround(screen.getByRole("heading", { name: "A00001" }));
	expect(title).not.toBeNull();
	expect(titleKeyOf(title)).toBe("");
});

test("an item's sheet counts views under its asset tag; a create form has no badge", () => {
	setData([chairType], [chair]);
	renderAs("board", () => (
		<ItemSheet open onOpenChange={() => {}} item={chair} />
	));
	expect(screen.getByTestId("views").dataset.key).toBe("item:A00001");
	cleanup();
	renderAs("board", () => (
		<ItemSheet open onOpenChange={() => {}} initialAssetTag="A00002" />
	));
	expect(screen.getByText("New item")).toBeInTheDocument();
	expect(screen.queryByTestId("views")).toBeNull();
});

test("the header shows the item's asset tag in edit mode, not 'Item'", () => {
	setData([chairType], []);
	renderAs("board", () => (
		<ItemSheet open onOpenChange={() => {}} item={chair} />
	));
	expect(screen.getByRole("heading", { name: "A00001" })).toBeInTheDocument();
	expect(screen.queryByRole("heading", { name: "Item" })).toBeNull();
});

test("morph: the loading skeleton's plain-label rows carry no key", () => {
	setData([], []);
	renderAs("board", () => <ItemSheet open onOpenChange={() => {}} loading />);
	expect(sheetSkeleton()).toBeInTheDocument();
	expect(keyedIn(document)).toHaveLength(0);
});

// --- keys: E unlocks, Delete deletes ---------------------------------------

test("item: E unlocks the fields, once; they start locked", () => {
	setData([chairType], [chair]);
	renderAs("board", () => (
		<ItemSheet open onOpenChange={() => {}} item={chair} />
	));
	expect(screen.getByRole("group", { name: "Description" })).toBeVisible();
	expect(screen.queryByRole("textbox", { name: "Description" })).toBeNull();
	fireEvent.keyDown(document, { key: "e" });
	expect(screen.getByLabelText("Description")).not.toHaveAttribute(
		"readonly"
	);
	fireEvent.keyDown(document, { key: "e" });
	expect(screen.getByRole("group", { name: "Description" })).toBeVisible();
});

test("item: Delete removes the open row once; typing, a shut sheet and a create form ignore it", async () => {
	setData([chairType], [chair]);
	mockRemove.mockResolvedValue(undefined);
	const [open, setOpen] = createSignal(true);
	renderAs("board", () => (
		<ItemSheet open={open()} onOpenChange={() => {}} item={chair} />
	));

	// The description is read-only text until the sheet is unlocked.
	fireEvent.keyDown(document, { key: "e" });
	const input = screen.getByLabelText("Description");
	fireEvent.keyDown(input, { key: "Delete" });
	await Promise.resolve();
	expect(mockRemove).not.toHaveBeenCalled();

	fireEvent.keyDown(document, { key: "Delete" });
	await waitFor(() => {
		expect(mockRemove).toHaveBeenCalledTimes(1);
	});
	expect(mockRemove).toHaveBeenCalledWith(chair._id);

	mockRemove.mockClear();
	setOpen(false);
	fireEvent.keyDown(document, { key: "Delete" });
	await Promise.resolve();
	expect(mockRemove).not.toHaveBeenCalled();
	cleanup();

	renderAs("board", () => <ItemSheet open onOpenChange={() => {}} />);
	fireEvent.keyDown(document, { key: "Delete" });
	await Promise.resolve();
	expect(mockRemove).not.toHaveBeenCalled();
});

test("item: the header Delete and unlock buttons name their keys in a chip while peeking", () => {
	setData([chairType], [chair]);
	renderAs("board", () => (
		<ShortcutPeekProvider>
			<ShortcutPeekButton />
			<ItemSheet open onOpenChange={() => {}} item={chair} />
		</ShortcutPeekProvider>
	));
	const remove = screen.getByRole("button", { name: "Delete item" });
	const unlock = screen.getByRole("button", { name: "Unlock to edit" });
	expect(remove).toHaveAttribute("aria-keyshortcuts", "Delete");
	expect(unlock).toHaveAttribute("aria-keyshortcuts", "E");
	expect(remove.querySelector("kbd")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: /shortcut/i }));
	expect(remove.querySelector("kbd")).not.toBeNull();
	expect(unlock.querySelector("kbd")).not.toBeNull();
});

test("F opens the copy-from dialog on a new item, once; typing, a missing list and an edit ignore it", async () => {
	setData([chairType], []);
	renderAs("board", () => <ItemSheet open onOpenChange={() => {}} />);
	fireEvent.keyDown(document, { key: "f" });
	await Promise.resolve();
	expect(screen.queryByRole("button", { name: "A00001 Chair" })).toBeNull();
	cleanup();

	setData([chairType], [chair]);
	renderAs("board", () => <ItemSheet open onOpenChange={() => {}} />);
	fireEvent.keyDown(screen.getByLabelText("Description"), { key: "f" });
	await Promise.resolve();
	expect(screen.queryByRole("button", { name: "A00001 Chair" })).toBeNull();
	fireEvent.keyDown(document, { key: "f" });
	expect(
		await screen.findByRole("button", { name: "A00001 Chair" })
	).toBeInTheDocument();
	cleanup();

	renderAs("board", () => (
		<ItemSheet open onOpenChange={() => {}} item={chair} />
	));
	fireEvent.keyDown(document, { key: "f" });
	await Promise.resolve();
	expect(screen.queryByRole("button", { name: "A00001 Chair" })).toBeNull();
});

test("the Copy from item button names its key in a chip while peeking", () => {
	setData([chairType], [chair]);
	renderAs("board", () => (
		<ShortcutPeekProvider>
			<ShortcutPeekButton />
			<ItemSheet open onOpenChange={() => {}} />
		</ShortcutPeekProvider>
	));
	const copy = screen.getByRole("button", { name: /Copy from item/ });
	expect(copy).toHaveAttribute("aria-keyshortcuts", "F");
	expect(copy.querySelector("kbd")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: /show keyboard/i }));
	expect(copy.querySelector("kbd")).not.toBeNull();
});

test("item: typing a description sends nothing until it is blurred", async () => {
	setData([chairType], [chair]);
	renderAs("board", () => (
		<ItemSheet open onOpenChange={() => {}} item={chair} />
	));
	fireEvent.keyDown(document, { key: "e" });
	fireEvent.input(screen.getByLabelText("Description"), {
		target: { value: "Storage room" },
	});
	await flush();
	expect(mockUpdate).not.toHaveBeenCalled();
});

test("item: clearing the description and blurring saves null", () => {
	setData([chairType], [chair]);
	renderAs("board", () => (
		<ItemSheet open onOpenChange={() => {}} item={chair} />
	));
	fireEvent.keyDown(document, { key: "e" });
	const description = screen.getByLabelText("Description");
	fireEvent.input(description, { target: { value: "" } });
	fireEvent.blur(description);
	expect(mockUpdate).toHaveBeenCalledTimes(1);
	expect(mockUpdate).toHaveBeenCalledWith({
		id: chair._id,
		description: null,
	});
});

test("item: a dirty description is saved to the item it began on when the sheet shows another", () => {
	const other: Item = {
		...chair,
		_id: "items:other" as Item["_id"],
		assetTag: "A00002",
		description: "Window seat",
	};
	setData([chairType], [chair, other]);
	const [shown, setShown] = createSignal<Item | undefined>(chair);
	renderAs("board", () => (
		<ItemSheet open onOpenChange={() => {}} item={shown()} />
	));
	fireEvent.keyDown(document, { key: "e" });
	fireEvent.input(screen.getByLabelText("Description"), {
		target: { value: "Storage room" },
	});
	setShown(other);
	expect(mockUpdate).toHaveBeenCalledTimes(1);
	expect(mockUpdate).toHaveBeenCalledWith({
		id: chair._id,
		description: "Storage room",
	});
	expect(mockUpdate).not.toHaveBeenCalledWith(
		expect.objectContaining({ id: other._id })
	);
});

test("create: typing a description does not write until Create", () => {
	setData([chairType], [chair]);
	renderAs("board", () => (
		<ItemSheet open onOpenChange={() => {}} initialAssetTag="A00001" />
	));
	fireEvent.input(screen.getByLabelText("Description"), {
		target: { value: "Meeting room" },
	});
	expect(mockUpdate).not.toHaveBeenCalled();
	expect(mockCreate).not.toHaveBeenCalled();
});

test("edit mode survives a save: a refetched item keeps the fields unlocked", () => {
	setData([chairType], [chair]);
	const [shown, setShown] = createSignal<Item | undefined>(chair);
	renderAs("board", () => (
		<ItemSheet open onOpenChange={() => {}} item={shown()} />
	));
	fireEvent.keyDown(document, { key: "e" });
	expect(
		screen.getByRole("button", { name: "Lock these fields" })
	).toBeInTheDocument();
	// The query pushes the saved row: a new object with the same id.
	setShown({ ...chair, description: "Storage room" });
	expect(
		screen.getByRole("button", { name: "Lock these fields" })
	).toBeInTheDocument();
});

test("Log section: the board sees the section, and its log waits until it is opened", () => {
	renderAs("board", () => (
		<ItemSheet open onOpenChange={() => {}} item={chair} />
	));
	expect(screen.getByRole("button", { name: "Log" })).toBeInTheDocument();
	expect(screen.queryByTestId("log-view")).toBeNull();
});

test("Log section: a member sees no Log section", () => {
	renderAs("member", () => (
		<ItemSheet open onOpenChange={() => {}} item={chair} />
	));
	expect(screen.queryByRole("button", { name: "Log" })).toBeNull();
	expect(screen.queryByTestId("log-view")).toBeNull();
});
