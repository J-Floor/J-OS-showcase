import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { err } from "neverthrow";
import { createSignal, For } from "solid-js";
import { describe, expect, test, vi } from "vitest";

import { Select } from "../Select/Select.tsx";

import { SingleSelect } from "./SingleSelect.tsx";

// jsdom workaround: zag's Select calls element.scrollTo when the list opens.
if (!(Element.prototype as { scrollTo?: unknown }).scrollTo) {
	Element.prototype.scrollTo = () => {};
}

const VALUES = ["a", "b"] as const;

function options() {
	return (
		<>
			<Select.Option value="a">A</Select.Option>
			<Select.Option value="b">B</Select.Option>
		</>
	);
}

function trigger(): HTMLElement {
	return screen.getByRole("combobox");
}

/** Opens the list when it is closed, then waits for zag to show it. */
async function open(): Promise<void> {
	if (trigger().getAttribute("aria-expanded") !== "true") {
		fireEvent.click(trigger());
	}
	await screen.findByRole("listbox");
}

async function pick(label: string): Promise<void> {
	await open();
	fireEvent.click(screen.getByRole("option", { name: label }));
}

function clearSelect(): void {
	fireEvent.click(screen.getByRole("button", { name: "Clear value" }));
}

async function flush(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("SingleSelect", () => {
	test("a pick commits the typed value", async () => {
		const onCommit = vi.fn();
		render(() => (
			<SingleSelect
				label="L"
				value="a"
				values={VALUES}
				onCommit={onCommit}
			>
				{options()}
			</SingleSelect>
		));
		await pick("B");
		await waitFor(() => {
			expect(onCommit.mock.calls).toEqual([["b", undefined]]);
		});
	});

	test("a clear commits null", async () => {
		const onCommit = vi.fn();
		render(() => (
			<SingleSelect
				label="L"
				value="a"
				values={VALUES}
				allowClearing
				onCommit={onCommit}
			>
				{options()}
			</SingleSelect>
		));
		clearSelect();
		await waitFor(() => {
			expect(onCommit.mock.calls).toEqual([[null, undefined]]);
		});
	});

	test("the pick shows while its save is in flight", async () => {
		render(() => (
			<SingleSelect
				label="L"
				value="a"
				values={VALUES}
				onCommit={vi.fn()}
			>
				{options()}
			</SingleSelect>
		));
		await pick("B");
		await waitFor(() => {
			expect(trigger()).toHaveTextContent("B");
		});
	});

	test("a required select has no clear button, so it never commits null", () => {
		render(() => (
			<SingleSelect
				label="L"
				value="a"
				required
				allowClearing
				values={VALUES}
				onCommit={vi.fn()}
			>
				{options()}
			</SingleSelect>
		));
		expect(
			screen.queryByRole("button", { name: "Clear value" })
		).not.toBeInTheDocument();
	});

	test("a remote change during a pending save shows the new value", async () => {
		const [value, setValue] = createSignal<string | null>("a");
		render(() => (
			<SingleSelect
				label="L"
				value={value()}
				values={VALUES}
				onCommit={() => new Promise(() => null)}
			>
				{options()}
			</SingleSelect>
		));
		await pick("B");
		await waitFor(() => {
			expect(trigger()).toHaveTextContent("B");
		});
		setValue(null);
		await waitFor(() => {
			expect(trigger().textContent).toBe("");
		});
	});

	test("re-picking the old value during a save is sent", async () => {
		const onCommit =
			vi.fn<(value: string | null, key: unknown) => undefined>();
		render(() => (
			<SingleSelect
				label="L"
				value="a"
				values={VALUES}
				onCommit={onCommit}
			>
				{options()}
			</SingleSelect>
		));
		await pick("B");
		await waitFor(() => {
			expect(onCommit).toHaveBeenCalledTimes(1);
		});
		await pick("A");
		await waitFor(() => {
			expect(onCommit.mock.calls.map((call) => call[0])).toEqual([
				"b",
				"a",
			]);
		});
	});

	test("a refused pick reverts", async () => {
		render(() => (
			<SingleSelect
				label="L"
				value="a"
				values={VALUES}
				onCommit={() => Promise.resolve(err({ message: "No." }))}
			>
				{options()}
			</SingleSelect>
		));
		await pick("B");
		await flush();
		await waitFor(() => {
			expect(trigger()).toHaveTextContent("A");
		});
	});

	test("a value outside `values` is never committed", async () => {
		const onCommit = vi.fn();
		render(() => (
			<SingleSelect
				label="L"
				value="a"
				values={["a"]}
				onCommit={onCommit}
			>
				{options()}
			</SingleSelect>
		));
		await pick("B");
		await flush();
		expect(onCommit).not.toHaveBeenCalled();
	});

	test("a pick commits under the resetKey it was made on", async () => {
		const onCommit = vi.fn();
		render(() => (
			<SingleSelect
				label="L"
				value="a"
				values={VALUES}
				resetKey="row-1"
				onCommit={onCommit}
			>
				{options()}
			</SingleSelect>
		));
		await pick("B");
		await waitFor(() => {
			expect(onCommit.mock.calls).toEqual([["b", "row-1"]]);
		});
	});

	test("a value set before its options exist shows their label once they arrive", async () => {
		const [rows, setRows] = createSignal<
			{ value: string; label: string }[]
		>([]);
		render(() => (
			<SingleSelect label="Pick" value="b" values={VALUES}>
				<For each={rows()}>
					{(row) => (
						<Select.Option value={row.value}>
							{row.label}
						</Select.Option>
					)}
				</For>
			</SingleSelect>
		));
		setRows([
			{ value: "a", label: "A" },
			{ value: "b", label: "B" },
		]);
		await waitFor(() => {
			expect(trigger()).toHaveTextContent("B");
		});
	});
});
