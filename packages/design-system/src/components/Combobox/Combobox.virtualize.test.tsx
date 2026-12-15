// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { For, type JSX } from "solid-js";
import { afterEach, describe, expect, test } from "vitest";

import {
	people,
	restoreListboxLayout,
	stubListboxLayout,
} from "../../test/listboxLayout.ts";

import { Combobox } from "./Combobox.tsx";

function options(list: typeof people): JSX.Element {
	return (
		<For each={list}>
			{(person) => (
				<Combobox.Option value={person.value}>
					{person.label}
				</Combobox.Option>
			)}
		</For>
	);
}

function longList(): JSX.Element {
	return options(people);
}

function open(): void {
	fireEvent.click(screen.getByRole("combobox"));
}

/**
 * Types into the input and waits a tick. zag processes the `input` event on
 * its own queue, so `onInputValueChange` — and therefore our filtering —
 * lands a tick after `fireEvent` returns.
 */
async function type(value: string): Promise<void> {
	fireEvent.input(screen.getByRole("combobox"), { target: { value } });
	await Promise.resolve();
	await new Promise((resolve) => setTimeout(resolve, 0));
}

afterEach(() => {
	restoreListboxLayout();
});

describe("Combobox virtualize", () => {
	test("renders only a window of 300 options", async () => {
		stubListboxLayout("combobox");
		render(() => (
			<Combobox.Root label="Person" virtualize>
				{longList()}
			</Combobox.Root>
		));
		open();
		await waitFor(() => {
			expect(screen.getAllByRole("option").length).toBeGreaterThan(0);
		});
		expect(screen.getAllByRole("option").length).toBeLessThan(60);
	});

	test("End highlights the last option and renders it", async () => {
		stubListboxLayout("combobox");
		render(() => (
			<Combobox.Root label="Person" virtualize>
				{longList()}
			</Combobox.Root>
		));
		open();
		await screen.findAllByRole("option");
		fireEvent.keyDown(screen.getByRole("combobox"), { key: "End" });

		await waitFor(() => {
			expect(
				screen.getByRole("option", { name: "Person 299" })
			).toHaveAttribute("data-highlighted");
		});
	});

	test("typing windows the matches, with their position", async () => {
		stubListboxLayout("combobox");
		render(() => (
			<Combobox.Root label="Person" virtualize>
				{longList()}
			</Combobox.Root>
		));
		open();
		await screen.findAllByRole("option");
		await type("Person 2");
		// "Person 2", "Person 20" to "Person 29", "Person 200" to "Person 299".
		await waitFor(() => {
			expect(screen.getAllByRole("option")[0]).toHaveAttribute(
				"aria-setsize",
				"111"
			);
		});
		const rows = screen.getAllByRole("option");
		expect(rows[0]).toHaveAttribute("aria-posinset", "1");
	});

	test("a filtered option reports its place among the matches", async () => {
		stubListboxLayout("combobox");
		render(() => (
			<Combobox.Root label="Person" virtualize>
				{longList()}
			</Combobox.Root>
		));
		open();
		await screen.findAllByRole("option");
		await type("Person 1");
		// "Person 1", "Person 10" to "Person 19", "Person 100" to "Person 199".
		await waitFor(() => {
			expect(screen.getAllByRole("option")[0]).toHaveAttribute(
				"aria-setsize",
				"111"
			);
		});
		expect(screen.getAllByRole("option")[0]).toHaveAttribute(
			"aria-posinset",
			"1"
		);
	});

	test("reopening the list after a close still renders its rows", async () => {
		stubListboxLayout("combobox");
		render(() => (
			<Combobox.Root label="Person" virtualize value={["v60"]}>
				{options(people.slice(0, 100))}
			</Combobox.Root>
		));
		open();
		await waitFor(() => {
			expect(
				screen.getByRole("option", { name: "Person 60" })
			).toBeInTheDocument();
		});
		fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
		await waitFor(() => {
			expect(screen.getByRole("combobox")).toHaveAttribute(
				"aria-expanded",
				"false"
			);
		});
		open();
		await waitFor(() => {
			expect(
				screen.getByRole("option", { name: "Person 60" })
			).toBeInTheDocument();
		});
		expect(screen.getAllByRole("option").length).toBeLessThan(60);
	});

	test("the selected option renders and is highlighted when the list opens", async () => {
		stubListboxLayout("combobox");
		render(() => (
			<Combobox.Root label="Person" virtualize value={["v150"]}>
				{longList()}
			</Combobox.Root>
		));
		open();
		await waitFor(() => {
			expect(
				screen.getByRole("option", { name: "Person 150" })
			).toHaveAttribute("data-highlighted");
		});
	});

	test("without stubbed layout every option renders (fallback)", async () => {
		const fifty = people.slice(0, 50);
		render(() => (
			<Combobox.Root label="Person" virtualize>
				{options(fifty)}
			</Combobox.Root>
		));
		open();
		await waitFor(() => {
			expect(screen.getAllByRole("option")).toHaveLength(50);
		});
	});

	test("a row that survives a filter keeps its DOM node", async () => {
		stubListboxLayout("combobox");
		render(() => (
			<Combobox.Root label="Person" virtualize>
				{longList()}
			</Combobox.Root>
		));
		open();
		const before = await screen.findByRole("option", { name: "Person 0" });
		await type("Person 0");
		await waitFor(() => {
			expect(screen.getAllByRole("option").length).toBeLessThan(20);
		});
		expect(screen.getByRole("option", { name: "Person 0" })).toBe(before);
	});
});
