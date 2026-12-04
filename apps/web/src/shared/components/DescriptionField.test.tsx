// @vitest-environment happy-dom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, expect, test, vi } from "vitest";

import type { SyncedField } from "../createSyncedField.ts";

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

function field(value: string): SyncedField<string> {
	return { value: () => value, set: vi.fn(), flush: vi.fn() };
}

test("editing shows a text area holding the text", () => {
	render(() => (
		<DescriptionField description={field("see https://example.com/")} />
	));
	expect(screen.getByLabelText("Description")).toHaveValue(
		"see https://example.com/"
	);
});

test("editing with a link shows the text area and the link under it", () => {
	render(() => (
		<DescriptionField description={field("see https://example.com/a")} />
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
		<DescriptionField description={field("see https://example.com/a")} />
	));
	expect(screen.queryByRole("link")).toBeNull();
	expect(
		screen.getByRole("list", { name: "Links in description" })
	).toHaveTextContent("https://example.com/a");
});

test("without a link there is no row and no lookup", () => {
	render(() => <DescriptionField description={field("just words")} />);
	expect(screen.queryByRole("list")).toBeNull();
	expect(convexMock.enabled).toEqual([]);
});

test("read-only shows the text with its link clickable and no text area", () => {
	render(() => (
		<DescriptionField
			description={field("see https://example.com/")}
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

function typedField() {
	const [value, setValue] = createSignal("");
	const description: SyncedField<string> = {
		value,
		set: setValue,
		flush: vi.fn(),
	};
	return { description, setValue };
}

test("the links row waits for typing to stop, and keeps its items while typing on", async () => {
	vi.useFakeTimers();
	try {
		const { description } = typedField();
		render(() => <DescriptionField description={description} />);
		const box = screen.getByRole("textbox", { name: "Description" });
		fireEvent.input(box, { target: { value: "https://exa" } });
		await vi.advanceTimersByTimeAsync(200);
		expect(screen.queryByRole("link")).toBeNull();
		await vi.advanceTimersByTimeAsync(300);
		expect(screen.getByRole("link")).toHaveAttribute(
			"href",
			"https://exa/"
		);
		const anchor = screen.getByRole("link");
		fireEvent.input(box, {
			target: { value: "https://exa and more words" },
		});
		await vi.advanceTimersByTimeAsync(500);
		expect(screen.getByRole("link")).toBe(anchor);
	} finally {
		vi.useRealTimers();
	}
});

test("a value that was not typed here shows its links at once", async () => {
	vi.useFakeTimers();
	try {
		const { description, setValue } = typedField();
		render(() => <DescriptionField description={description} />);
		setValue("see https://example.com/other");
		await vi.advanceTimersByTimeAsync(0);
		expect(screen.getByRole("link")).toHaveAttribute(
			"href",
			"https://example.com/other"
		);
	} finally {
		vi.useRealTimers();
	}
});

test("the same link typed many times is looked up once", () => {
	const url = "https://example.com/a";
	render(() => (
		<DescriptionField
			description={field(Array.from({ length: 51 }, () => url).join(" "))}
		/>
	));
	expect(convexMock.urls.at(-1)).toEqual([url]);
	expect(
		within(
			screen.getByRole("list", { name: "Links in description" })
		).getAllByRole("listitem")
	).toHaveLength(51);
});
