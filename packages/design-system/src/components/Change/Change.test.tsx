// @vitest-environment happy-dom
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, expect, test } from "vitest";

import { Change } from "./Change.tsx";

afterEach(cleanup);

test("shows the old value struck through, an arrow, then the new value", () => {
	render(() => (
		<Change
			before={<span>31 Dec 2026</span>}
			after={<span>15 Dec 2026</span>}
		/>
	));
	const before = screen.getByText("31 Dec 2026");
	expect(before.closest("[data-part='before']")).not.toBeNull();
	const after = screen
		.getByText("15 Dec 2026")
		.closest("[data-part='after']");
	expect(after).not.toBeNull();
	expect(after?.getAttribute("class")).toMatch(/after/);
	expect(screen.getByText("trending_flat")).toHaveAttribute(
		"aria-hidden",
		"true"
	);
});

test("gives screen readers the from and to order", () => {
	render(() => (
		<Change before={<span>Draft</span>} after={<span>Published</span>} />
	));
	expect(
		screen.getByText("Changed from", { exact: true })
	).toBeInTheDocument();
	expect(screen.getByText("to", { exact: true })).toBeInTheDocument();
});

test("a label renders once, above the change row", () => {
	const { container } = render(() => (
		<Change
			label="Due"
			before={<span>Draft</span>}
			after={<span>Published</span>}
		/>
	));
	const labels = container.querySelectorAll("[data-part='label']");
	expect(labels).toHaveLength(1);
	expect(labels[0]).toHaveTextContent("Due");
	const row = container.querySelector("[data-part='row']");
	expect(
		labels[0]?.compareDocumentPosition(row as Node) &
			Node.DOCUMENT_POSITION_FOLLOWING
	).toBeTruthy();
	expect(screen.getAllByText("Due")).toHaveLength(1);
});

test("without a label no label renders", () => {
	const { container } = render(() => (
		<Change before={<span>Draft</span>} after={<span>Published</span>} />
	));
	expect(container.querySelector("[data-part='label']")).toBeNull();
});

test("its wrappers are block boxes, so block content inside a value holds its own lines", () => {
	const { container } = render(() => (
		<Change
			label="Date"
			before={<p>31 Dec 2026</p>}
			after={<p>15 Dec 2026</p>}
		/>
	));
	const root = container.querySelector("[data-part='root']");
	expect(root?.tagName).toBe("DIV");
	expect(container.querySelector("[data-part='row']")?.tagName).toBe("DIV");
	expect(container.querySelector("[data-part='before']")?.tagName).toBe(
		"DIV"
	);
	expect(container.querySelector("[data-part='after']")?.tagName).toBe("DIV");
});
