// @vitest-environment happy-dom
import { ShortcutPeekProvider } from "@j-os/design-system";
import {
	createMemoryHistory,
	MemoryRouter,
	Route,
	useNavigate,
} from "@solidjs/router";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import { getFunctionName } from "convex/server";
import { ok } from "neverthrow";
import { Show } from "solid-js";
import { afterEach, expect, test, vi } from "vitest";

const {
	mockStart,
	mockQuery,
	mockPrint,
	itemsData,
	itemTypesData,
	categoriesData,
} = vi.hoisted(() => ({
	mockStart: vi.fn(),
	mockQuery: vi.fn(),
	mockPrint: vi.fn(() => Promise.resolve()),
	// `undefined` matches the routed `useQuery` stub below — set per-test to
	// exercise the entity-selection wiring without disturbing the tests that
	// never touch it.
	itemsData: { current: undefined as unknown[] | undefined },
	itemTypesData: { current: undefined as unknown[] | undefined },
	categoriesData: { current: undefined as unknown[] | undefined },
}));

// `ItemsTab`/`ItemTypesTab`/`CategoriesTab` are fully mocked so these tests
// never render the real table/sheet stack (Select, canvas QR codes, etc.) —
// but each mock renders a `role="dialog"` whenever the REAL
// `createEntitySelection` it's handed (built by `InventoryPage`, not mocked)
// reports a row open. That way the tests assert the observable sheet output
// of the actual migrated selection wiring, not an internal prop shape.
vi.mock("./tabs/ItemsTab.tsx", () => ({
	ItemsTab: (props: {
		selection: {
			open: () => boolean;
			creating: () => boolean;
			selected: () => { assetTag: string } | undefined;
		};
		newItemAssetTag?: () => string | undefined;
		active: boolean;
	}) => (
		<div data-active={String(props.active)}>
			items-tab
			<Show when={props.selection.creating()}>
				<div role="dialog">New item {props.newItemAssetTag?.()}</div>
			</Show>
			<Show when={props.selection.open() && props.selection.selected()}>
				{(row) => <div role="dialog">Item {row().assetTag}</div>}
			</Show>
		</div>
	),
}));
vi.mock("./tabs/ItemTypesTab.tsx", () => ({
	ItemTypesTab: (props: {
		selection: {
			open: () => boolean;
			selected: () => { name: string } | undefined;
		};
	}) => (
		<div>
			types-tab
			<Show when={props.selection.open() && props.selection.selected()}>
				{(row) => <div role="dialog">Item type {row().name}</div>}
			</Show>
		</div>
	),
}));
vi.mock("./tabs/CategoriesTab.tsx", () => ({
	CategoriesTab: (props: {
		selection: {
			open: () => boolean;
			selected: () => { name: string } | undefined;
		};
	}) => (
		<div>
			categories-tab
			<Show when={props.selection.open() && props.selection.selected()}>
				{(row) => <div role="dialog">Category {row().name}</div>}
			</Show>
		</div>
	),
}));

vi.mock("convex-solidjs", () => ({
	useConvexClient: () => ({ query: mockQuery }),
	useMutation: () => ({ mutate: vi.fn() }),
	// `ItemsTab`/`ItemTypesTab`/`CategoriesTab` are all mocked above, so the
	// only live `useQuery` callers left in the tree are the three
	// `entity.useRows()` calls `InventoryPage` makes directly. Convex's `api`
	// is a proxy whose refs aren't `===`-stable (see EventsPage.test.tsx), so
	// route by the query's stable string name instead.
	useQuery: (function_: unknown) => {
		const name = getFunctionName(
			function_ as Parameters<typeof getFunctionName>[0]
		);
		if (name === "inventory:listItemTypes") {
			return { data: () => itemTypesData.current };
		}
		return name === "inventory:listCategories"
			? { data: () => categoriesData.current }
			: { data: () => itemsData.current };
	},
}));

vi.mock("./scan/qrScan.ts", async (importOriginal) => {
	const actual = await importOriginal<typeof import("./scan/qrScan.ts")>();
	return { ...actual, startQrScan: mockStart };
});

vi.mock("./print/printInventoryList.ts", () => ({
	printInventoryList: mockPrint,
}));

import {
	everyToolbarHoldsAControl,
	renderAs,
} from "../../../test-stubs/renderAs.tsx";
import { AbilityProvider, type Role } from "../../lib/ability.tsx";
import { ConfirmProvider } from "../../shared/confirm.tsx";
import { ShortcutPeekButton } from "../../shared/ShortcutPeekButton.tsx";

import { InventoryPage } from "./InventoryPage.tsx";

afterEach(() => {
	cleanup();
	mockStart.mockReset();
	mockQuery.mockReset();
	mockPrint.mockClear();
	itemsData.current = undefined;
	itemTypesData.current = undefined;
	categoriesData.current = undefined;
});

const chairItem = {
	_id: "items:chair",
	_creationTime: 0,
	assetTag: "A00001",
	typeId: "itemTypes:chair",
	typeName: "Chair",
	categoryId: "itemCategories:furniture",
	categoryName: "Furniture",
};

function hangUntilAbort() {
	mockStart.mockImplementation(
		(_video: unknown, _onDetect: unknown, signal: AbortSignal) =>
			new Promise((resolve) => {
				signal.addEventListener(
					"abort",
					() => {
						resolve(ok());
					},
					{ once: true }
				);
			})
	);
}

function detectThenHang(raw: string) {
	mockStart.mockImplementation(
		(
			_video: unknown,
			detect: (value: string) => void,
			signal: AbortSignal
		) => {
			detect(raw);
			return new Promise((resolve) => {
				signal.addEventListener(
					"abort",
					() => {
						resolve(ok());
					},
					{ once: true }
				);
			});
		}
	);
}

function renderPage(role: Role) {
	return renderAs(
		role,
		() => (
			<ConfirmProvider>
				<InventoryPage />
			</ConfirmProvider>
		),
		{ at: "/" }
	);
}

test("board sees all three tab triggers and add buttons", () => {
	renderPage("board");
	expect(screen.getByRole("tab", { name: "Items" })).toBeInTheDocument();
	expect(screen.getByRole("tab", { name: "Item types" })).toBeInTheDocument();
	expect(screen.getByRole("tab", { name: "Categories" })).toBeInTheDocument();
	expect(
		screen.getByRole("button", { name: /New item/ })
	).toBeInTheDocument();
	expect(screen.getByRole("button", { name: /Scan QR/ })).toBeInTheDocument();
});

test("member sees no inventory tabs", () => {
	renderPage("member");
	expect(
		screen.queryByRole("tab", { name: "Items" })
	).not.toBeInTheDocument();
	expect(
		screen.queryByRole("button", { name: /Scan QR/ })
	).not.toBeInTheDocument();
});

test("Scan QR opens the camera dialog", async () => {
	hangUntilAbort();
	renderPage("board");
	fireEvent.click(screen.getByRole("button", { name: /Scan QR/ }));
	expect(await screen.findByText("Scan asset tag")).toBeInTheDocument();
});

test("an invalid QR payload keeps the scanner open with an error", async () => {
	detectThenHang("not-a-tag");
	renderPage("board");
	fireEvent.click(screen.getByRole("button", { name: /Scan QR/ }));
	expect(
		await screen.findByText(
			"This QR isn't an asset tag (expected e.g. A00000)."
		)
	).toBeInTheDocument();
	expect(mockQuery).not.toHaveBeenCalled();
});

test("an unknown asset tag closes the scanner and asks whether to add it", async () => {
	detectThenHang("Z00099");
	mockQuery.mockResolvedValue(null);
	renderPage("board");
	fireEvent.click(screen.getByRole("button", { name: /Scan QR/ }));
	expect(await screen.findByText("No item for Z00099")).toBeInTheDocument();
	expect(
		screen.getByText(
			"Nothing is registered under this asset tag. Add a new item with this tag?"
		)
	).toBeInTheDocument();
	expect(
		await screen.findByRole("button", { name: /Add item/ })
	).toBeInTheDocument();
	await waitFor(() => {
		expect(
			screen.queryByRole("dialog", { name: "Scan asset tag" })
		).not.toBeInTheDocument();
	});
});

test("declining the unknown-tag question adds nothing", async () => {
	detectThenHang("Z00099");
	mockQuery.mockResolvedValue(null);
	renderPage("board");
	fireEvent.click(screen.getByRole("button", { name: /Scan QR/ }));
	fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
	await waitFor(() => {
		expect(
			screen.queryByRole("dialog", { name: "No item for Z00099" })
		).not.toBeInTheDocument();
	});
	expect(screen.queryByText(/New item Z/)).toBeNull();
});

test("confirming the unknown-tag question opens a new item with that tag", async () => {
	detectThenHang("Z00099");
	mockQuery.mockResolvedValue(null);
	renderPage("board");
	fireEvent.click(screen.getByRole("button", { name: /Scan QR/ }));
	fireEvent.click(await screen.findByRole("button", { name: "Add item" }));
	expect(await screen.findByText("New item Z00099")).toBeInTheDocument();
});

function renderAt(start: string) {
	return renderAs("board", () => <InventoryPage />, { at: start });
}

const chairType = {
	_id: "itemTypes:chair",
	_creationTime: 0,
	name: "Chair",
	categoryId: "itemCategories:furniture",
	categoryName: "Furniture",
};

const furnitureCategory = {
	_id: "itemCategories:furniture",
	_creationTime: 0,
	name: "Furniture",
};

test("a deep-link item param opens the item sheet once the item is loaded", async () => {
	itemsData.current = [chairItem];
	renderAt("/inventory?tab=items&item=A00001");
	expect(await screen.findByRole("dialog")).toHaveTextContent("A00001");
});

test("scanning a full deep-link URL opens the matching item", async () => {
	itemsData.current = [chairItem];
	mockQuery.mockResolvedValue({ _id: "items:chair" });
	detectThenHang("https://x.test/inventory?tab=items&item=A00001");
	renderPage("board");
	fireEvent.click(screen.getByRole("button", { name: /Scan QR/ }));
	// The scan dialog and the item sheet are both `role="dialog"`, and the
	// scan-to-item handoff is async (resolves the tag, closes the scanner,
	// opens the sheet) — `findByRole` alone would grab whichever dialog is
	// mounted on its first check. Keep asserting until the one on screen is
	// the item sheet.
	await waitFor(() => {
		expect(screen.getByRole("dialog")).toHaveTextContent("A00001");
	});
});

test("a deep-link type param opens the item-type sheet", async () => {
	itemTypesData.current = [chairType];
	renderAt("/inventory?tab=types&type=itemTypes:chair");
	expect(await screen.findByRole("dialog")).toHaveTextContent("Chair");
});

test("a deep-link category param opens the category sheet", async () => {
	categoriesData.current = [furnitureCategory];
	renderAt("/inventory?tab=categories&category=itemCategories:furniture");
	expect(await screen.findByRole("dialog")).toHaveTextContent("Furniture");
});

test("switching tabs closes the open sheet and does not reopen it on switching back (#63)", async () => {
	itemsData.current = [chairItem];
	renderAt("/inventory?tab=items&item=A00001");
	expect(await screen.findByRole("dialog")).toHaveTextContent("A00001");

	// A manual tab switch is a new subject: the item sheet (a Portal, still
	// mounted on the now-hidden Items tab) must close rather than float over
	// the tab the user just asked for.
	fireEvent.click(screen.getByRole("tab", { name: "Item types" }));
	await waitFor(() => {
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
	});

	// Switching back must not reopen it from a lingering `?item=` param —
	// `close()` only writes the URL while its own tab is active, so without an
	// explicit clear the stale param would silently reopen the sheet here.
	fireEvent.click(screen.getByRole("tab", { name: "Items" }));
	await waitFor(() => {
		expect(screen.getByText("items-tab")).toBeInTheDocument();
	});
	expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("a command-palette navigation to another tab closes the previous tab's sheet (#63)", async () => {
	itemsData.current = [chairItem];
	itemTypesData.current = [chairType];
	let navigate!: ReturnType<typeof useNavigate>;
	const history = createMemoryHistory();
	history.set({
		value: "/inventory?tab=items&item=A00001",
		scroll: false,
		replace: true,
	});
	render(() => (
		<MemoryRouter history={history}>
			<Route
				path="/inventory"
				component={() => {
					navigate = useNavigate();
					return (
						<AbilityProvider role="board">
							<InventoryPage />
						</AbilityProvider>
					);
				}}
			/>
		</MemoryRouter>
	));

	// The item sheet opens from the inbound deep-link.
	expect(await screen.findByRole("dialog")).toHaveTextContent("A00001");

	// A command-palette navigation changes `?tab=` WITHOUT going through the
	// Tabs' own `urlParam.set` (which is the only place that used to close the
	// siblings). The item sheet — a still-mounted Portal on the now-hidden
	// Items tab — must close rather than float under the type sheet.
	navigate("/inventory?tab=types&type=itemTypes:chair", { scroll: false });

	// The type sheet opens...
	await waitFor(() => {
		expect(screen.getByText("Item type Chair")).toBeInTheDocument();
	});
	// ...and the item sheet is gone. `queryByText` matches hidden nodes too, so
	// a sheet left open inside the now-hidden Items tab would still be found —
	// this is the assertion that goes red without the close-when-inactive fix.
	expect(screen.queryByText("Item A00001")).not.toBeInTheDocument();
});

test("the toolbar Print button prints the whole list in query order", async () => {
	// Two rows in a deliberately non-sorted order: the toolbar prints
	// `itemRows()` verbatim (the PDF renderer does not sort), so this pins both
	// that the WHOLE list is forwarded (not just the first row) AND that the
	// query order is preserved. One row would pass even if it truncated.
	const deskItem = { ...chairItem, _id: "items:desk", assetTag: "A00002" };
	itemsData.current = [deskItem, chairItem];
	renderPage("board");
	const print = screen.getByRole("button", {
		name: /print inventory list/i,
	});
	fireEvent.click(print);
	await waitFor(() => {
		expect(mockPrint).toHaveBeenCalledTimes(1);
	});
	const [rows] = mockPrint.mock.calls[0] as unknown as [(typeof chairItem)[]];
	expect(rows.map((row) => row.assetTag)).toEqual(["A00002", "A00001"]);
});

test("the toolbar Print button is disabled when there are no items", () => {
	itemsData.current = [];
	renderPage("board");
	expect(
		screen.getByRole("button", { name: /print inventory list/i })
	).toBeDisabled();
});

// --- keys ---------------------------------------------------------------

function renderAtWithHistory(start: string) {
	const history = createMemoryHistory();
	history.set({ value: start, scroll: false, replace: true });
	render(() => (
		<ShortcutPeekProvider>
			<ShortcutPeekButton />
			<MemoryRouter history={history}>
				<Route
					path="/inventory"
					component={() => (
						<AbilityProvider role="board">
							<ConfirmProvider>
								<InventoryPage />
							</ConfirmProvider>
						</AbilityProvider>
					)}
				/>
			</MemoryRouter>
		</ShortcutPeekProvider>
	));
	return history;
}

test("N opens the new item sheet, once", async () => {
	renderAtWithHistory("/inventory");
	fireEvent.keyDown(document, { key: "n" });
	expect(await screen.findByRole("dialog")).toHaveTextContent("New item");
	expect(screen.getAllByRole("dialog")).toHaveLength(1);
});

test("Y and G open a new type and a new category on their own tabs only", async () => {
	const history = renderAtWithHistory("/inventory?tab=types");
	fireEvent.keyDown(document, { key: "g" });
	await Promise.resolve();
	expect(history.get()).not.toContain("category=");
	fireEvent.keyDown(document, { key: "y" });
	await waitFor(() => {
		expect(history.get()).toContain("type=");
	});
	cleanup();

	const other = renderAtWithHistory("/inventory?tab=categories");
	fireEvent.keyDown(document, { key: "y" });
	await Promise.resolve();
	expect(other.get()).not.toContain("type=");
	fireEvent.keyDown(document, { key: "g" });
	await waitFor(() => {
		expect(other.get()).toContain("category=");
	});
});

test("S opens the scanner and P prints the whole list", async () => {
	hangUntilAbort();
	itemsData.current = [chairItem];
	renderAtWithHistory("/inventory");
	fireEvent.keyDown(document, { key: "p" });
	await waitFor(() => {
		expect(mockPrint).toHaveBeenCalledTimes(1);
	});
	expect(mockPrint).toHaveBeenCalledWith([chairItem]);
	fireEvent.keyDown(document, { key: "s" });
	expect(await screen.findByText("Scan asset tag")).toBeInTheDocument();
});

test("P does nothing with no items to print", async () => {
	itemsData.current = [];
	renderAtWithHistory("/inventory");
	fireEvent.keyDown(document, { key: "p" });
	await Promise.resolve();
	expect(mockPrint).not.toHaveBeenCalled();
});

test("the page keys are ignored while typing, over an open sheet and over the scanner", async () => {
	hangUntilAbort();
	itemsData.current = [chairItem];
	renderAtWithHistory("/inventory?tab=items&item=A00001");
	await screen.findByRole("dialog");
	const input = document.createElement("input");
	document.body.append(input);
	for (const key of ["n", "s", "p"]) fireEvent.keyDown(input, { key });
	input.remove();
	for (const key of ["n", "s", "p"]) fireEvent.keyDown(document, { key });
	await Promise.resolve();
	expect(screen.getByRole("dialog")).toHaveTextContent("Item A00001");
	expect(screen.queryByText("Scan asset tag")).toBeNull();
	expect(mockPrint).not.toHaveBeenCalled();
});

test("the toolbar buttons name their keys in a chip while peeking", () => {
	itemsData.current = [chairItem];
	renderAtWithHistory("/inventory");
	const keys = [
		[/New item/, "N"],
		[/Scan QR/, "S"],
		[/Print inventory list/, "P"],
	] as const;
	for (const [name, key] of keys) {
		const button = screen.getByRole("button", { name });
		expect(button).toHaveAttribute("aria-keyshortcuts", key);
		expect(button.querySelector("kbd")).toBeNull();
	}
	fireEvent.click(screen.getByRole("button", { name: /show keyboard/i }));
	for (const [name] of keys) {
		expect(
			screen.getByRole("button", { name }).querySelector("kbd")
		).not.toBeNull();
	}
});

test("the type and category buttons name their keys in a chip while peeking", () => {
	renderAtWithHistory("/inventory?tab=types");
	const add = screen.getByRole("button", { name: /New item type/ });
	expect(add).toHaveAttribute("aria-keyshortcuts", "Y");
	fireEvent.click(screen.getByRole("button", { name: /show keyboard/i }));
	expect(add.querySelector("kbd")).not.toBeNull();
	cleanup();

	renderAtWithHistory("/inventory?tab=categories");
	const addCategory = screen.getByRole("button", { name: /New category/ });
	expect(addCategory).toHaveAttribute("aria-keyshortcuts", "G");
});

test("the items tab hands its batch keys no focus while the scanner is open", async () => {
	hangUntilAbort();
	renderAtWithHistory("/inventory");
	const tab = screen.getByText("items-tab");
	expect(tab).toHaveAttribute("data-active", "true");
	fireEvent.click(screen.getByRole("button", { name: /Scan QR/ }));
	await screen.findByText("Scan asset tag");
	expect(tab).toHaveAttribute("data-active", "false");
});

test("View log: the board has it in the tab bar; a member gets none and no empty toolbar", () => {
	renderPage("board");
	expect(
		screen.getByRole("button", { name: "View log" })
	).toBeInTheDocument();
	expect(everyToolbarHoldsAControl()).toBe(true);
	cleanup();
	renderPage("member");
	expect(screen.queryByRole("button", { name: "View log" })).toBeNull();
	expect(everyToolbarHoldsAControl()).toBe(true);
});

test("View log opens the inventory log", async () => {
	const { history } = renderPage("board");
	fireEvent.click(screen.getByRole("button", { name: "View log" }));
	await waitFor(() => {
		expect(history?.get()).toBe("/log?page=inventory");
	});
});
