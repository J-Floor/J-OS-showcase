// @vitest-environment happy-dom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import { afterEach, expect, test, vi } from "vitest";

import { pickOption } from "../../../test-stubs/uiHelpers.ts";

import { OptionSelect } from "./OptionSelect.tsx";

afterEach(cleanup);

const OPTIONS = [
	{ value: "a", label: "Alpha" },
	{ value: "b", label: "Beta" },
] as const;

test("shows the placeholder with no value", () => {
	render(() => (
		<OptionSelect
			label="Letter"
			placeholder="Pick one"
			options={OPTIONS}
			value={undefined}
			onCommit={() => {}}
		/>
	));
	expect(screen.getByRole("combobox", { name: "Letter" })).toHaveTextContent(
		"Pick one"
	);
});

test("a new pick commits the value", async () => {
	const onCommit = vi.fn();
	render(() => (
		<OptionSelect
			label="Letter"
			options={OPTIONS}
			value="a"
			onCommit={onCommit}
		/>
	));
	await pickOption("Letter", "Beta");
	expect(onCommit).toHaveBeenCalledExactlyOnceWith("b", undefined);
});

test("picking the current value again commits nothing", async () => {
	const onCommit = vi.fn();
	render(() => (
		<OptionSelect
			label="Letter"
			options={OPTIONS}
			value="a"
			onCommit={onCommit}
		/>
	));
	await pickOption("Letter", "Alpha");
	expect(onCommit).not.toHaveBeenCalled();
});

test("a select commits null when emptied, if it allows clearing", async () => {
	const onCommit = vi.fn();
	render(() => (
		<OptionSelect
			label="Letter"
			options={OPTIONS}
			value="a"
			allowClearing
			onCommit={onCommit}
		/>
	));
	fireEvent.click(screen.getByRole("button", { name: /clear/i }));
	await waitFor(() => {
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(null, undefined);
	});
});

test("a select has no clear control unless it allows clearing", () => {
	render(() => (
		<OptionSelect
			label="Letter"
			options={OPTIONS}
			value="a"
			onCommit={() => {}}
		/>
	));
	expect(screen.queryByRole("button", { name: /clear/i })).toBeNull();
});

test("a required select has no clear control, even if it allows clearing", () => {
	render(() => (
		<OptionSelect
			label="Letter"
			options={OPTIONS}
			value="a"
			required
			allowClearing
			onCommit={() => {}}
		/>
	));
	expect(screen.queryByRole("button", { name: /clear/i })).toBeNull();
});

test("re-picking the old value during a save is sent", async () => {
	const onCommit = vi.fn(() => new Promise<never>(() => {}));
	render(() => (
		<OptionSelect
			label="Letter"
			options={OPTIONS}
			value="a"
			onCommit={onCommit}
		/>
	));
	await pickOption("Letter", "Beta");
	await pickOption("Letter", "Alpha");
	expect(onCommit.mock.calls).toEqual([
		["b", undefined],
		["a", undefined],
	]);
});
