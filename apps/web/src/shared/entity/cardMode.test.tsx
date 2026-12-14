// @vitest-environment happy-dom
import { cleanup, render, screen } from "@solidjs/testing-library";
import { type JSX, createSignal } from "solid-js";
import { afterEach, describe, expect, test } from "vitest";

import type { PageCardRecord } from "../../../convex/cli/heldCard.ts";

import { cliModeOf } from "./cardEntry.ts";
import {
	type CardMode,
	EDIT_MODE,
	fixedField,
	isReadOnly,
	isShown,
	ModeValue,
} from "./cardMode.tsx";

afterEach(cleanup);

function control(
	bound: { value: () => string },
	isLocked: boolean
): JSX.Element {
	return (
		<output data-testid="control" data-read-only={String(isLocked)}>
			{bound.value()}
		</output>
	);
}

describe("isShown", () => {
	test("edit and read show every field", () => {
		expect(isShown(EDIT_MODE, "title")).toBe(true);
		expect(isShown({ kind: "read" }, "title")).toBe(true);
	});

	test("cli with all fields shows every field", () => {
		const mode: CardMode<"title" | "date"> = {
			kind: "cli",
			fields: "all",
			before: {},
		};
		expect(isShown(mode, "date")).toBe(true);
	});

	test("cli with a list shows only the listed fields", () => {
		const mode: CardMode<"title" | "date"> = {
			kind: "cli",
			fields: ["title"],
			before: {},
		};
		expect(isShown(mode, "title")).toBe(true);
		expect(isShown(mode, "date")).toBe(false);
	});
});

describe("isReadOnly", () => {
	test("only edit is writable", () => {
		expect(isReadOnly(EDIT_MODE)).toBe(false);
		expect(isReadOnly({ kind: "read" })).toBe(true);
		expect(isReadOnly({ kind: "cli", fields: "all", before: {} })).toBe(
			true
		);
	});
});

describe("fixedField", () => {
	test("holds its value and ignores commits", () => {
		const field = fixedField(3);
		expect(field.value()).toBe(3);
		expect(field.commit(7)).toBeUndefined();
		expect(field.value()).toBe(3);
	});
});

describe("cliModeOf", () => {
	test("takes a held record's fields and before values, typed by the card's field union", () => {
		const record: PageCardRecord = {
			values: { title: "New", dueDate: "2026-01-02" },
			before: { title: "Old" },
			names: {},
			fields: ["title", "dueDate"],
		};
		const mode: CardMode<"title" | "dueDate"> = cliModeOf<
			"title" | "dueDate"
		>(record);
		const edit: CardMode<"title"> = EDIT_MODE;
		expect(mode).toEqual({
			kind: "cli",
			fields: ["title", "dueDate"],
			before: { title: "Old" },
		});
		expect(isShown(mode, "dueDate")).toBe(true);
		expect(isShown(edit, "title")).toBe(true);
	});
});

describe("ModeValue", () => {
	const field = { value: () => "New title", commit: () => {} };

	test("edit passes the live field and readOnly false", () => {
		render(() => (
			<ModeValue mode={EDIT_MODE} name="title" field={field}>
				{control}
			</ModeValue>
		));
		const node = screen.getByTestId("control");
		expect(node).toHaveAttribute("data-read-only", "false");
		expect(node).toHaveTextContent("New title");
		expect(document.querySelectorAll('[data-scope="change"]')).toHaveLength(
			0
		);
	});

	test("cli without a before value renders one read-only control", () => {
		render(() => (
			<ModeValue
				mode={{ kind: "cli", fields: "all", before: {} }}
				name="title"
				field={field}
			>
				{control}
			</ModeValue>
		));
		expect(screen.getAllByTestId("control")).toHaveLength(1);
		expect(screen.getByTestId("control")).toHaveAttribute(
			"data-read-only",
			"true"
		);
		expect(document.querySelectorAll('[data-scope="change"]')).toHaveLength(
			0
		);
	});

	test("cli with a before value renders old and new, both read-only, inside a change", () => {
		const { container } = render(() => (
			<ModeValue
				mode={{
					kind: "cli",
					fields: "all",
					before: { title: "Old title" },
				}}
				name="title"
				field={field}
			>
				{control}
			</ModeValue>
		));
		const change = container.querySelector('[data-scope="change"]');
		expect(change).not.toBeNull();
		const nodes = screen.getAllByTestId("control");
		expect(nodes).toHaveLength(2);
		expect(change?.querySelector('[data-part="before"]')).toContainElement(
			nodes[0]
		);
		expect(change?.querySelector('[data-part="after"]')).toContainElement(
			nodes[1]
		);
		expect(nodes[0]).toHaveTextContent("Old title");
		expect(nodes[1]).toHaveTextContent("New title");
		expect(nodes[0]).toHaveAttribute("data-read-only", "true");
		expect(nodes[1]).toHaveAttribute("data-read-only", "true");
	});

	test("a changed held value updates the old control's text", () => {
		const [mode, setMode] = createSignal<CardMode<"title">>({
			kind: "cli",
			fields: "all",
			before: { title: "Old title" },
		});
		render(() => (
			<ModeValue mode={mode()} name="title" field={field}>
				{control}
			</ModeValue>
		));
		expect(screen.getAllByTestId("control")[0]).toHaveTextContent(
			"Old title"
		);
		setMode({
			kind: "cli",
			fields: "all",
			before: { title: "Older title" },
		});
		expect(screen.getAllByTestId("control")[0]).toHaveTextContent(
			"Older title"
		);
	});

	test("switching edit to read flips the control's read-only flag", () => {
		const [mode, setMode] = createSignal<CardMode<"title">>(EDIT_MODE);
		render(() => (
			<ModeValue mode={mode()} name="title" field={field}>
				{control}
			</ModeValue>
		));
		expect(screen.getByTestId("control")).toHaveAttribute(
			"data-read-only",
			"false"
		);
		setMode({ kind: "read" });
		expect(screen.getByTestId("control")).toHaveAttribute(
			"data-read-only",
			"true"
		);
	});
});

describe("ModeValue label", () => {
	const field = { value: () => "New title", commit: () => {} };

	test("a held change with a label renders the label once and hides both sides' own labels", () => {
		const hidden: boolean[] = [];
		const { container } = render(() => (
			<ModeValue
				mode={{
					kind: "cli",
					fields: "all",
					before: { title: "Old title" },
				}}
				name="title"
				field={field}
				label="Title"
			>
				{(bound, isLocked, isLabelHidden) => {
					hidden.push(isLabelHidden);
					return control(bound, isLocked);
				}}
			</ModeValue>
		));
		expect(container.querySelectorAll('[data-part="label"]')).toHaveLength(
			1
		);
		expect(screen.getByText("Title")).toBeInTheDocument();
		expect(hidden).toEqual([true, true]);
	});

	test("a held change without a label leaves each control its own label", () => {
		const hidden: boolean[] = [];
		render(() => (
			<ModeValue
				mode={{
					kind: "cli",
					fields: "all",
					before: { title: "Old title" },
				}}
				name="title"
				field={field}
			>
				{(bound, isLocked, isLabelHidden) => {
					hidden.push(isLabelHidden);
					return control(bound, isLocked);
				}}
			</ModeValue>
		));
		expect(hidden).toEqual([false, false]);
		expect(document.querySelectorAll('[data-part="label"]')).toHaveLength(
			0
		);
	});

	test("without a held value the control is told its label is shown", () => {
		const hidden: boolean[] = [];
		render(() => (
			<ModeValue
				mode={EDIT_MODE}
				name="title"
				field={field}
				label="Title"
			>
				{(bound, isLocked, isLabelHidden) => {
					hidden.push(isLabelHidden);
					return control(bound, isLocked);
				}}
			</ModeValue>
		));
		expect(hidden).toEqual([false]);
		expect(document.querySelectorAll('[data-part="label"]')).toHaveLength(
			0
		);
	});
});
