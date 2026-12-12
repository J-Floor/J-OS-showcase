// @vitest-environment happy-dom
import { ShortcutPeekProvider } from "@j-os/design-system";
import { cleanup, fireEvent, screen, waitFor } from "@solidjs/testing-library";
import { ConvexError } from "convex/values";
import { createSignal } from "solid-js";
/** The sheet's Log section is board-only, so every render here is a board. */
import { afterEach, expect, test, vi } from "vitest";

const { mockCreate, mockUpdate, mockRemove, mockUseItemTypesByCategory } =
	vi.hoisted(() => ({
		mockCreate: vi.fn(),
		mockUpdate: vi.fn().mockResolvedValue(undefined),
		mockRemove: vi.fn(),
		// Records the resolved categoryId each call so tests can assert the
		// sheet asks for `undefined` (no subscription) in create mode and the
		// real id in edit mode.
		mockUseItemTypesByCategory: vi.fn(),
	}));

const furnitureTypes = [
	{ _id: "itemTypes:chair", name: "Chair" },
	{ _id: "itemTypes:table", name: "Table" },
];

afterEach(() => {
	cleanup();
	mockCreate.mockClear();
	mockUpdate.mockClear();
	mockRemove.mockClear();
	mockUseItemTypesByCategory.mockClear();
});

// A read-only description looks its links up; these tests have no backend.
vi.mock("../../../shared/links/useFlaggedLinks.ts", () => ({
	useFlaggedLinks: () => () => ({}),
}));

// The board-only view badge reads a query these tests do not serve.
vi.mock("../../../shared/views/ViewCount.tsx");

// The log has its own tests. Here it is a stub that shows the source it gets,
// so a test can read which record its History section is on.
vi.mock("../../../shared/log/LogView.tsx", () => ({
	LogView: (props: { source: unknown }) => (
		<output data-testid="log-view">{JSON.stringify(props.source)}</output>
	),
}));

vi.mock("../data/inventoryData.ts", () => ({
	useCategoryActions: () => ({
		create: mockCreate,
		update: mockUpdate,
		remove: mockRemove,
	}),
	useItemTypesByCategory: (categoryId: () => string | undefined) => {
		const id = categoryId();
		mockUseItemTypesByCategory(id);
		return {
			data: () => {
				if (id === "itemCategories:furniture") return furnitureTypes;
				return id === "itemCategories:empty" ? [] : undefined;
			},
		};
	},
}));

import {
	sheetKeys,
	sheetSkeleton,
	tableRowKeys,
} from "../../../../test-stubs/morphKeys.tsx";
import { renderAs } from "../../../../test-stubs/renderAs.tsx";
import { flush, flushMicrotasks } from "../../../../test-stubs/uiHelpers.ts";
import { ShortcutPeekButton } from "../../../shared/ShortcutPeekButton.tsx";
import { categoryColumns } from "../columns/categoryColumns.tsx";
import type { Category } from "../data/inventoryData.ts";

import { CategorySheet } from "./CategorySheet.tsx";

const furniture: Category = {
	_id: "itemCategories:furniture" as Category["_id"],
	_creationTime: 0,
	name: "Furniture",
	description: "Chairs and tables",
};

test("new category: Create is disabled until a name is entered", () => {
	renderAs("board", () => <CategorySheet open onOpenChange={() => {}} />);
	expect(screen.getByText("New category")).toBeInTheDocument();
	expect(
		screen.getByRole("button", { name: /Create category/ })
	).toBeDisabled();

	fireEvent.input(screen.getByLabelText("Name"), {
		target: { value: "IT" },
	});
	// A disabled button with a `disabledReason` renders through a Tooltip
	// wrapper (MakeDisablable); losing `disabled` swaps back to the bare
	// button, which is a different DOM node — re-query rather than reuse the
	// captured reference from the disabled render.
	expect(
		screen.getByRole("button", { name: /Create category/ })
	).not.toBeDisabled();
});

test("editing an existing category shows its fields and no create button", () => {
	renderAs("board", () => (
		<CategorySheet open onOpenChange={() => {}} category={furniture} />
	));
	expect(
		screen.getByRole("heading", { name: "Furniture" })
	).toBeInTheDocument();
	expect(screen.getByLabelText("Name")).toHaveValue("Furniture");
	expect(
		screen.getByRole("group", { name: "Description" })
	).toHaveTextContent("Chairs and tables");
	expect(
		screen.queryByRole("button", { name: /Create category/ })
	).not.toBeInTheDocument();
});

test("blurring the name field autosaves that field only", () => {
	renderAs("board", () => (
		<CategorySheet open onOpenChange={() => {}} category={furniture} />
	));
	const name = screen.getByLabelText("Name");
	fireEvent.input(name, { target: { value: "Fixtures" } });
	expect(mockUpdate).not.toHaveBeenCalled();
	fireEvent.blur(name);
	expect(mockUpdate).toHaveBeenCalledTimes(1);
	expect(mockUpdate).toHaveBeenCalledWith({
		id: furniture._id,
		name: "Fixtures",
	});
});

test("edit mode: the item types accordion lists the category's types by name", () => {
	renderAs("board", () => (
		<CategorySheet open onOpenChange={() => {}} category={furniture} />
	));
	expect(mockUseItemTypesByCategory).toHaveBeenCalledWith(furniture._id);
	expect(screen.getByText("Item types (2)")).toBeInTheDocument();
	expect(screen.getByText("Chair")).toBeInTheDocument();
	expect(screen.getByText("Table")).toBeInTheDocument();
});

test("create mode: no item-types sublist is rendered and no category id is requested", () => {
	renderAs("board", () => <CategorySheet open onOpenChange={() => {}} />);
	expect(mockUseItemTypesByCategory).toHaveBeenCalledWith(undefined);
	expect(screen.queryByText(/^Item types \(/)).not.toBeInTheDocument();
	expect(screen.queryByText("Chair")).not.toBeInTheDocument();
});

// --- tri-state: create / loading / loaded --------------------------------

test("loading: shows the skeleton (shaped like the loaded fields), not the create form or the 'New category' title", () => {
	renderAs("board", () => (
		<CategorySheet open onOpenChange={() => {}} loading />
	));
	expect(screen.queryByText("New category")).toBeNull();
	expect(screen.queryByLabelText("Name")).toBeNull();
	expect(
		screen.queryByRole("button", { name: /Create category/ })
	).toBeNull();
	expect(sheetSkeleton()).toBeInTheDocument();
	expect(screen.getByText("Description")).toBeInTheDocument();
});

test("loading with a category also set (stale-during-refetch) still shows the skeleton, not the name", () => {
	renderAs("board", () => (
		<CategorySheet
			open
			onOpenChange={() => {}}
			category={furniture}
			loading
		/>
	));
	expect(screen.queryByDisplayValue("Furniture")).toBeNull();
	expect(screen.queryByRole("heading", { name: "Furniture" })).toBeNull();
});

test("no category, not loading: shows the create form and 'New category' title", () => {
	renderAs("board", () => <CategorySheet open onOpenChange={() => {}} />);
	expect(screen.getByText("New category")).toBeInTheDocument();
	expect(screen.getByLabelText("Name")).toBeInTheDocument();
	expect(
		screen.getByRole("button", { name: /Create category/ })
	).toBeInTheDocument();
});

test("item types still loading: skeleton list and count skeleton, no '(0)' or empty copy", () => {
	renderAs("board", () => (
		<CategorySheet
			open
			onOpenChange={() => {}}
			category={{
				...furniture,
				_id: "itemCategories:pending" as Category["_id"],
			}}
		/>
	));
	expect(document.querySelector("[data-skeleton-list]")).toBeInTheDocument();
	expect(screen.queryByText(/\(0\)/)).toBeNull();
	expect(screen.queryByText("No item types yet")).toBeNull();
});

test("item types loaded empty: shows (0) and the empty copy", () => {
	renderAs("board", () => (
		<CategorySheet
			open
			onOpenChange={() => {}}
			category={{
				...furniture,
				_id: "itemCategories:empty" as Category["_id"],
			}}
		/>
	));
	expect(screen.getByText("Item types (0)")).toBeInTheDocument();
	expect(screen.getByText("No item types yet")).toBeInTheDocument();
	expect(document.querySelector("[data-skeleton-list]")).toBeNull();
});

test("a refused create keeps the sheet open and says why; a later success closes it", async () => {
	mockCreate.mockRejectedValueOnce(
		new ConvexError({ code: "Forbidden", message: "You can't do that." })
	);
	mockCreate.mockResolvedValueOnce("itemCategories:new");
	const onOpenChange = vi.fn();
	renderAs("board", () => <CategorySheet open onOpenChange={onOpenChange} />);
	fireEvent.input(screen.getByLabelText("Name"), {
		target: { value: "IT" },
	});
	expect(screen.getByLabelText("Name")).not.toHaveAttribute("aria-invalid");
	fireEvent.click(screen.getByRole("button", { name: /Create category/ }));
	expect(await screen.findByText("You can't do that.")).toBeInTheDocument();
	expect(screen.getByLabelText("Name")).toHaveAttribute(
		"aria-invalid",
		"true"
	);
	expect(onOpenChange).not.toHaveBeenCalled();

	// The refused run settles a tick after its error shows; until then the
	// button is busy and swallows a click.
	const create = screen.getByRole("button", { name: /Create category/ });
	await waitFor(() => {
		expect(create).not.toHaveAttribute("aria-busy", "true");
	});
	fireEvent.click(create);
	await waitFor(() => {
		expect(onOpenChange).toHaveBeenCalledWith(false);
	});
	expect(screen.queryByText("You can't do that.")).toBeNull();
});

test("morph: the category's columns pair with the sheet values showing the same field", () => {
	const row = tableRowKeys(categoryColumns(), furniture);
	expect(row.title).toBe("name");
	expect(row.cells).toEqual(["description"]);

	renderAs("board", () => (
		<CategorySheet open onOpenChange={() => {}} category={furniture} />
	));
	// The name column is the row's title: it flies into the sheet title.
	expect(sheetKeys()).toEqual(["description"]);
});

test("the header names the category in edit mode and says 'New category' in create mode", () => {
	renderAs("board", () => (
		<CategorySheet open onOpenChange={() => {}} category={furniture} />
	));
	expect(
		screen.getByRole("heading", { name: "Furniture" })
	).toBeInTheDocument();
	cleanup();

	renderAs("board", () => <CategorySheet open onOpenChange={() => {}} />);
	expect(
		screen.getByRole("heading", { name: "New category" })
	).toBeInTheDocument();
});

// --- keys: E unlocks, Delete deletes ---------------------------------------

test("category: E unlocks the fields, once; they start locked", () => {
	renderAs("board", () => (
		<CategorySheet open onOpenChange={() => {}} category={furniture} />
	));
	const name = screen.getByLabelText("Name");
	expect(name).toHaveAttribute("readonly");
	fireEvent.keyDown(document, { key: "e" });
	expect(name).not.toHaveAttribute("readonly");
	fireEvent.keyDown(document, { key: "e" });
	expect(name).toHaveAttribute("readonly");
});

test("category: Delete removes the open row once; typing, a shut sheet and a create form ignore it", async () => {
	mockRemove.mockResolvedValue(undefined);
	const [open, setOpen] = createSignal(true);
	renderAs("board", () => (
		<CategorySheet
			open={open()}
			onOpenChange={() => {}}
			category={furniture}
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
	expect(mockRemove).toHaveBeenCalledWith(furniture._id);

	mockRemove.mockClear();
	setOpen(false);
	fireEvent.keyDown(document, { key: "Delete" });
	await Promise.resolve();
	expect(mockRemove).not.toHaveBeenCalled();
	cleanup();

	renderAs("board", () => <CategorySheet open onOpenChange={() => {}} />);
	fireEvent.keyDown(document, { key: "Delete" });
	await Promise.resolve();
	expect(mockRemove).not.toHaveBeenCalled();
});

test("category: the header Delete and unlock buttons name their keys in a chip while peeking", () => {
	renderAs("board", () => (
		<ShortcutPeekProvider>
			<ShortcutPeekButton />
			<CategorySheet open onOpenChange={() => {}} category={furniture} />
		</ShortcutPeekProvider>
	));
	const remove = screen.getByRole("button", { name: "Delete category" });
	const unlock = screen.getByRole("button", { name: "Unlock to edit" });
	expect(remove).toHaveAttribute("aria-keyshortcuts", "Delete");
	expect(unlock).toHaveAttribute("aria-keyshortcuts", "E");
	expect(remove.querySelector("kbd")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: /shortcut/i }));
	expect(remove.querySelector("kbd")).not.toBeNull();
	expect(unlock.querySelector("kbd")).not.toBeNull();
});

test("category: typing a name sends no update until it is blurred", async () => {
	renderAs("board", () => (
		<CategorySheet open onOpenChange={() => {}} category={furniture} />
	));
	fireEvent.input(screen.getByLabelText("Name"), {
		target: { value: "Seating" },
	});
	await flush();
	expect(mockUpdate).not.toHaveBeenCalled();
});

test("category: a blank name refused on blur sends nothing and says Required.", () => {
	renderAs("board", () => (
		<CategorySheet open onOpenChange={() => {}} category={furniture} />
	));
	const name = screen.getByLabelText("Name");
	fireEvent.input(name, { target: { value: "" } });
	fireEvent.blur(name);
	expect(mockUpdate).not.toHaveBeenCalled();
	expect(screen.getByText("Required.")).toBeInTheDocument();
});

test("category: a cleared description saves null on blur", () => {
	renderAs("board", () => (
		<CategorySheet open onOpenChange={() => {}} category={furniture} />
	));
	fireEvent.keyDown(document, { key: "e" });
	const description = screen.getByLabelText("Description");
	fireEvent.input(description, { target: { value: "" } });
	fireEvent.blur(description);
	expect(mockUpdate).toHaveBeenCalledTimes(1);
	expect(mockUpdate).toHaveBeenCalledWith({
		id: furniture._id,
		description: null,
	});
});

test("category: typing a name then closing sends one update to that category", () => {
	const onOpenChange = vi.fn();
	renderAs("board", () => (
		<CategorySheet open onOpenChange={onOpenChange} category={furniture} />
	));
	const name = screen.getByLabelText("Name");
	name.focus();
	fireEvent.input(name, {
		target: { value: "Seating" },
	});
	// A real click moves focus to Close first, which blurs the name field.
	const close = screen.getByRole("button", { name: "Close" });
	close.focus();
	fireEvent.click(close);
	expect(mockUpdate).toHaveBeenCalledTimes(1);
	expect(mockUpdate).toHaveBeenCalledWith({
		id: furniture._id,
		name: "Seating",
	});
});

test("category: switching to another category without a blur saves only the first", async () => {
	const other: Category = {
		...furniture,
		_id: "itemCategories:lighting" as Category["_id"],
		name: "Lighting",
	};
	const [shown, setShown] = createSignal<Category | undefined>(furniture);
	renderAs("board", () => (
		<CategorySheet open onOpenChange={() => {}} category={shown()} />
	));
	fireEvent.input(screen.getByLabelText("Name"), {
		target: { value: "Seating" },
	});
	setShown(other);
	await flushMicrotasks();
	expect(mockUpdate).toHaveBeenCalledTimes(1);
	expect(mockUpdate).toHaveBeenCalledWith({
		id: furniture._id,
		name: "Seating",
	});
	expect(mockUpdate).not.toHaveBeenCalledWith(
		expect.objectContaining({ id: other._id })
	);
});

test("category: create mode: a name typed enables Create and writes nothing", () => {
	renderAs("board", () => <CategorySheet open onOpenChange={() => {}} />);
	expect(mockCreate).not.toHaveBeenCalled();
	fireEvent.input(screen.getByLabelText("Name"), {
		target: { value: "Seating" },
	});
	expect(mockUpdate).not.toHaveBeenCalled();
	expect(mockCreate).not.toHaveBeenCalled();
	expect(screen.getByRole("button", { name: /Create/ })).toBeEnabled();
});

test("category: a delete refused by its item types says why, in edit mode", async () => {
	mockRemove.mockRejectedValueOnce(
		new ConvexError({
			code: "Conflict",
			message: "Item types still use this category.",
		})
	);
	const onOpenChange = vi.fn();
	renderAs("board", () => (
		<CategorySheet open onOpenChange={onOpenChange} category={furniture} />
	));
	fireEvent.keyDown(document, { key: "Delete" });
	expect(
		await screen.findByText("Item types still use this category.")
	).toBeInTheDocument();
	expect(mockRemove).toHaveBeenCalledWith(furniture._id);
	expect(onOpenChange).not.toHaveBeenCalled();
});

test("History: the board sees the section, and its log waits until it is opened", () => {
	renderAs("board", () => (
		<CategorySheet open onOpenChange={() => {}} category={furniture} />
	));
	expect(screen.getByRole("button", { name: "History" })).toBeInTheDocument();
	expect(screen.queryByTestId("log-view")).toBeNull();
});

test("History: a member sees no History section", () => {
	renderAs("member", () => (
		<CategorySheet open onOpenChange={() => {}} category={furniture} />
	));
	expect(screen.queryByRole("button", { name: "History" })).toBeNull();
	expect(screen.queryByTestId("log-view")).toBeNull();
});
