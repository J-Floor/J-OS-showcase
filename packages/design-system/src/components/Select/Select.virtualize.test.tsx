// @vitest-environment jsdom
import {
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@solidjs/testing-library";
import { createSignal, ErrorBoundary, For, type JSX, Show } from "solid-js";
import { afterEach, describe, expect, test, vi } from "vitest";

import {
	people,
	restoreListboxLayout,
	stubListboxLayout,
} from "../../test/listboxLayout.ts";
import { SingleSelect } from "../SingleSelect/SingleSelect.tsx";

import { Select } from "./Select.tsx";

function options(list: typeof people): JSX.Element {
	return (
		<For each={list}>
			{(person) => (
				<Select.Option value={person.value}>
					{person.label}
				</Select.Option>
			)}
		</For>
	);
}

function longList(): JSX.Element {
	return options(people);
}

function content(): HTMLElement {
	const element = document.querySelector<HTMLElement>(
		'[data-scope="select"][data-part="content"]'
	);
	if (!element) throw new Error("no select content mounted");
	return element;
}

function trigger(): HTMLElement {
	return screen.getByRole("combobox");
}

function open(): void {
	fireEvent.click(trigger());
}

afterEach(() => {
	restoreListboxLayout();
});

describe("Select virtualize", () => {
	test("renders only a window of 300 options", async () => {
		stubListboxLayout("select");
		render(() => (
			<Select.Root label="Person" virtualize>
				{longList()}
			</Select.Root>
		));
		open();
		await waitFor(() => {
			expect(
				within(content()).getAllByRole("option").length
			).toBeGreaterThan(0);
		});
		expect(within(content()).getAllByRole("option").length).toBeLessThan(
			60
		);
	});

	test("End highlights the last option and renders it", async () => {
		stubListboxLayout("select");
		render(() => (
			<Select.Root label="Person" virtualize>
				{longList()}
			</Select.Root>
		));
		open();
		await waitFor(() => {
			expect(
				within(content()).getAllByRole("option").length
			).toBeGreaterThan(0);
		});
		fireEvent.keyDown(content(), { key: "End" });

		await waitFor(() => {
			expect(
				within(content()).getByRole("option", { name: "Person 299" })
			).toHaveAttribute("data-highlighted");
		});
	});

	test("the selected option renders and is highlighted when the list opens", async () => {
		stubListboxLayout("select");
		render(() => (
			<Select.Root label="Person" virtualize value={["v150"]}>
				{longList()}
			</Select.Root>
		));
		open();
		await waitFor(() => {
			expect(
				within(content()).getByRole("option", { name: "Person 150" })
			).toHaveAttribute("data-highlighted");
		});
		expect(within(content()).getAllByRole("option").length).toBeLessThan(
			60
		);
	});

	test("options carry their position in the full list", async () => {
		stubListboxLayout("select");
		render(() => (
			<Select.Root label="Person" virtualize>
				{longList()}
			</Select.Root>
		));
		open();
		await waitFor(() => {
			expect(
				within(content()).getAllByRole("option").length
			).toBeGreaterThan(0);
		});
		expect(within(content()).getAllByRole("option")[0]).toHaveAttribute(
			"aria-setsize",
			"300"
		);
		expect(within(content()).getAllByRole("option")[0]).toHaveAttribute(
			"aria-posinset",
			"1"
		);
	});

	test("virtualize with an option group throws", () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		expect(() =>
			render(() => (
				<Select.Root label="Plan" virtualize>
					<Select.OptionsGroup>
						<Select.OptionsGroupLabel>
							Core
						</Select.OptionsGroupLabel>
						<Select.Option value="basic">Basic</Select.Option>
					</Select.OptionsGroup>
				</Select.Root>
			))
		).toThrow("Select.Root: virtualize cannot window option groups.");
	});

	test("SingleSelect windows its options", async () => {
		stubListboxLayout("select");
		render(() => (
			<SingleSelect
				label="Person"
				value={null}
				values={people.map((person) => person.value)}
				virtualize
			>
				{longList()}
			</SingleSelect>
		));
		open();
		await waitFor(() => {
			expect(
				within(content()).getAllByRole("option").length
			).toBeGreaterThan(0);
		});
		expect(within(content()).getAllByRole("option").length).toBeLessThan(
			60
		);
	});

	test("without stubbed layout every option renders (fallback)", async () => {
		render(() => (
			<Select.Root label="Person" virtualize>
				{options(people.slice(0, 50))}
			</Select.Root>
		));
		open();
		await waitFor(() => {
			expect(within(content()).getAllByRole("option")).toHaveLength(50);
		});
	});

	test("reopening the list after a close still renders its rows", async () => {
		stubListboxLayout("select");
		render(() => (
			<Select.Root label="Person" virtualize value={["v60"]}>
				{options(people.slice(0, 100))}
			</Select.Root>
		));
		open();
		await waitFor(() => {
			expect(
				within(content()).getByRole("option", { name: "Person 60" })
			).toBeInTheDocument();
		});
		fireEvent.keyDown(trigger(), { key: "Escape" });
		await waitFor(() => {
			expect(trigger()).toHaveAttribute("aria-expanded", "false");
		});
		open();
		await waitFor(() => {
			expect(trigger()).toHaveAttribute("aria-expanded", "true");
		});
		await waitFor(() => {
			expect(
				within(content()).getByRole("option", { name: "Person 60" })
			).toBeInTheDocument();
		});
		expect(within(content()).getAllByRole("option").length).toBeLessThan(
			60
		);
	});

	test("a group that mounts after the Root throws while virtualized", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		stubListboxLayout("select");
		const [grouped, setGrouped] = createSignal(false);
		render(() => (
			<ErrorBoundary
				fallback={(error: Error) => <p role="alert">{error.message}</p>}
			>
				<Select.Root label="Plan" virtualize>
					<Select.Option value="free">Free</Select.Option>
					<Show when={grouped()}>
						<Select.OptionsGroup>
							<Select.OptionsGroupLabel>
								Core
							</Select.OptionsGroupLabel>
							<Select.Option value="basic">Basic</Select.Option>
						</Select.OptionsGroup>
					</Show>
				</Select.Root>
			</ErrorBoundary>
		));
		expect(screen.queryByRole("alert")).toBeNull();
		setGrouped(true);
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"Select.Root: virtualize cannot window option groups."
		);
	});
});
