// @vitest-environment happy-dom
import { createSaveTracker, type SaveTracker } from "@j-os/design-system";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@solidjs/testing-library";
import { ConvexError } from "convex/values";
import { createRoot, createSignal } from "solid-js";
import { afterEach, expect, test, vi } from "vitest";

import { flush, flushMicrotasks } from "../../../test-stubs/uiHelpers.ts";
import { createEntityPatch } from "../entity/createEntityPatch.ts";

// The sheet's save tracker: a real one, handed to createEntityPatch through
// the context hook, so the test can read what the save status shows.
const saveSlot = vi.hoisted(() => {
	const slot: { current?: SaveTracker } = {};
	return slot;
});
vi.mock("@j-os/design-system", async (importOriginal) => ({
	...(await importOriginal<typeof import("@j-os/design-system")>()),
	useSaveTracker: () => saveSlot.current,
}));

const convexMock = vi.hoisted(() => ({
	flagged: Object.create(null) as Record<string, string>,
	enabled: [] as (boolean | undefined)[],
	urls: [] as string[][],
}));

vi.mock("convex-solidjs", () => ({
	useQuery: (
		_reference: unknown,
		args: () => { urls?: string[] },
		options: () => { enabled?: boolean }
	) => {
		convexMock.enabled.push(options().enabled);
		convexMock.urls.push(args().urls ?? []);
		return {
			data: () => convexMock.flagged,
			error: () => {},
			isLoading: () => false,
		};
	},
}));

import { DescriptionField } from "./DescriptionField.tsx";

afterEach(() => {
	cleanup();
	convexMock.flagged = Object.create(null) as Record<string, string>;
	convexMock.enabled = [];
	convexMock.urls = [];
});

test("editing shows a text area holding the text", () => {
	render(() => (
		<DescriptionField value="see https://example.com/" onCommit={vi.fn()} />
	));
	expect(screen.getByLabelText("Description")).toHaveValue(
		"see https://example.com/"
	);
});

test("editing with a link shows the text area and the link under it", () => {
	render(() => (
		<DescriptionField
			value="see https://example.com/a"
			onCommit={vi.fn()}
		/>
	));
	expect(screen.getByRole("textbox", { name: "Description" })).toBeVisible();
	const list = screen.getByRole("list", { name: "Links in description" });
	expect(within(list).getByRole("link")).toHaveAttribute(
		"href",
		"https://example.com/a"
	);
});

test("a flagged link in the row is not an anchor", () => {
	convexMock.flagged = { "https://example.com/a": "MALWARE" };
	render(() => (
		<DescriptionField
			value="see https://example.com/a"
			onCommit={vi.fn()}
		/>
	));
	expect(screen.queryByRole("link")).toBeNull();
	expect(
		screen.getByRole("list", { name: "Links in description" })
	).toHaveTextContent("https://example.com/a");
});

test("without a link there is no row and no lookup", () => {
	render(() => <DescriptionField value="just words" onCommit={vi.fn()} />);
	expect(screen.queryByRole("list")).toBeNull();
	expect(convexMock.enabled).toEqual([]);
});

test("read-only shows the text with its link clickable and no text area", () => {
	render(() => (
		<DescriptionField
			value="see https://example.com/"
			onCommit={vi.fn()}
			readOnly
		/>
	));
	expect(screen.queryByRole("textbox")).toBeNull();
	expect(
		screen.getByRole("group", { name: "Description" })
	).toHaveTextContent("see https://example.com/");
	expect(screen.getByRole("link")).toHaveAttribute(
		"href",
		"https://example.com/"
	);
});

test("typing writes nothing, and blur writes the trimmed text once", () => {
	const onCommit = vi.fn();
	render(() => <DescriptionField value="" onCommit={onCommit} />);
	const box = screen.getByRole("textbox", { name: "Description" });
	fireEvent.input(box, { target: { value: "  Drill set  " } });
	expect(onCommit).not.toHaveBeenCalled();
	fireEvent.blur(box);
	expect(onCommit).toHaveBeenCalledExactlyOnceWith("Drill set", undefined);
});

test("clearing the text and blurring writes null", () => {
	const onCommit = vi.fn();
	render(() => <DescriptionField value="old words" onCommit={onCommit} />);
	const box = screen.getByRole("textbox", { name: "Description" });
	fireEvent.input(box, { target: { value: "   " } });
	fireEvent.blur(box);
	expect(onCommit).toHaveBeenCalledExactlyOnceWith(null, undefined);
});

test("a dirty draft saves to the row it began on when resetKey changes", async () => {
	const onCommit = vi.fn();
	const [row, setRow] = createSignal("row-a");
	render(() => (
		<DescriptionField value="" onCommit={onCommit} resetKey={row()} />
	));
	const box = screen.getByRole("textbox", { name: "Description" });
	fireEvent.input(box, { target: { value: "typed on A" } });
	setRow("row-b");
	await flushMicrotasks();
	expect(onCommit).toHaveBeenCalledExactlyOnceWith("typed on A", "row-a");
});

test("the links row shows a URL only after the blur", () => {
	const [value, setValue] = createSignal<string | null>("");
	render(() => (
		<DescriptionField
			value={value()}
			onCommit={(next) => {
				setValue(next);
			}}
		/>
	));
	const box = screen.getByRole("textbox", { name: "Description" });
	fireEvent.input(box, { target: { value: "https://example.com/a" } });
	expect(screen.queryByRole("link")).toBeNull();
	fireEvent.blur(box);
	expect(screen.getByRole("link")).toHaveAttribute(
		"href",
		"https://example.com/a"
	);
});

test("typing reports each keystroke to onInput and writes nothing", () => {
	const onCommit = vi.fn();
	const onInput = vi.fn();
	render(() => (
		<DescriptionField value="" onCommit={onCommit} onInput={onInput} />
	));
	const box = screen.getByRole("textbox", { name: "Description" });
	fireEvent.input(box, { target: { value: "Drill" } });
	expect(onInput).toHaveBeenLastCalledWith("Drill");
	expect(onCommit).not.toHaveBeenCalled();
});

test("a value that was not typed here shows its links at once", () => {
	const [value, setValue] = createSignal<string | null>("");
	render(() => <DescriptionField value={value()} onCommit={vi.fn()} />);
	setValue("see https://example.com/other");
	expect(screen.getByRole("link")).toHaveAttribute(
		"href",
		"https://example.com/other"
	);
});

test("the same link typed many times is looked up once", () => {
	const url = "https://example.com/a";
	render(() => (
		<DescriptionField
			value={Array.from({ length: 51 }, () => url).join(" ")}
			onCommit={vi.fn()}
		/>
	));
	expect(convexMock.urls.at(-1)).toEqual([url]);
	expect(
		within(
			screen.getByRole("list", { name: "Links in description" })
		).getAllByRole("listitem")
	).toHaveLength(51);
});

const REFUSAL = { code: "Forbidden", message: "Not allowed." };

/** Two rows' descriptions on a server, the real `createEntityPatch` the
 *  description saves through, and the row the sheet shows. `shouldRefuse` decides
 *  whether the server turns writes away. */
function rowsOnServer(shouldRefuse: () => boolean) {
	return createRoot(() => {
		const tracker = createSaveTracker();
		saveSlot.current = tracker;
		const [server, setServer] = createSignal<Record<string, string | null>>(
			{ a: "a text", b: "b text" }
		);
		const [row, setRow] = createSignal("a");
		const entity = createEntityPatch<{ description: string | null }>({
			key: row,
			isOpen: () => true,
			write: (key, change) => {
				if (shouldRefuse())
					return Promise.reject(new ConvexError(REFUSAL));
				setServer((current) => ({
					...current,
					[key]: change.description,
				}));
				return Promise.resolve(null);
			},
		});
		function value(): string | null {
			return server()[row()] ?? null;
		}
		function commit(next: string | null, key?: string) {
			return entity.patch({ description: next }, key);
		}
		return { tracker, server, row, setRow, value, commit };
	});
}

test("a dirty draft saves to the row it began on when the row changes, and the new row shows its own value", async () => {
	const rows = rowsOnServer(() => false);
	render(() => (
		<DescriptionField
			value={rows.value()}
			onCommit={rows.commit}
			resetKey={rows.row()}
		/>
	));
	fireEvent.input(screen.getByRole("textbox", { name: "Description" }), {
		target: { value: "a new text" },
	});
	rows.setRow("b");
	await flushMicrotasks();
	expect(screen.getByRole("textbox", { name: "Description" })).toHaveValue(
		"b text"
	);
	await flush();
	expect(rows.server()).toEqual({ a: "a new text", b: "b text" });
});

test("a refused save for the row a draft began on reaches the save tracker, and the new row keeps its value", async () => {
	const rows = rowsOnServer(() => true);
	render(() => (
		<DescriptionField
			value={rows.value()}
			onCommit={rows.commit}
			resetKey={rows.row()}
		/>
	));
	fireEvent.input(screen.getByRole("textbox", { name: "Description" }), {
		target: { value: "a new text" },
	});
	rows.setRow("b");
	await flush();
	expect(rows.tracker.state()).toBe("failed");
	expect(screen.getByRole("textbox", { name: "Description" })).toHaveValue(
		"b text"
	);
	expect(rows.server()).toEqual({ a: "a text", b: "b text" });
});

test("labelHidden keeps the label as the text area's name and hides it visually", () => {
	render(() => (
		<DescriptionField value="Some text" onCommit={vi.fn()} labelHidden />
	));
	const area = screen.getByRole("textbox", { name: "Description" });
	expect(area).toBeInTheDocument();
	expect(screen.getByText("Description")).toHaveAttribute("data-hidden");
});

test("read-only with no text shows the empty dash, muted, not a bare label", () => {
	render(() => <DescriptionField value={null} onCommit={vi.fn()} readOnly />);
	expect(
		screen.getByRole("group", { name: "Description" })
	).toHaveTextContent("—");
	expect(screen.getByText("—")).toHaveAttribute("data-empty");
});

test("labelHidden on the read-only view keeps the group named and hides the label", () => {
	render(() => (
		<DescriptionField
			value="Some text"
			onCommit={vi.fn()}
			readOnly
			labelHidden
		/>
	));
	expect(
		screen.getByRole("group", { name: "Description" })
	).toBeInTheDocument();
	expect(screen.getByText("Description")).toHaveAttribute("data-hidden");
});

test("without labelHidden the label shows as before", () => {
	const { unmount } = render(() => (
		<DescriptionField value="Some text" onCommit={vi.fn()} readOnly />
	));
	expect(screen.getByText("Description")).not.toHaveAttribute("data-hidden");
	unmount();
	render(() => <DescriptionField value="Some text" onCommit={vi.fn()} />);
	expect(screen.getByText("Description")).not.toHaveAttribute("data-hidden");
});
