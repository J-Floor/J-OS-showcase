// @vitest-environment happy-dom
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, expect, test, vi } from "vitest";

// The text is linkified, which asks the Safe Browsing lookup for its links.
vi.mock("convex-solidjs", () => ({
	useQuery: () => ({
		data: () => ({}),
		error: () => {},
		isLoading: () => false,
	}),
}));

import { SheetDescriptionRow } from "./SheetDescriptionRow.tsx";

afterEach(cleanup);

const DESCRIPTION = {
	value: () => "Book the room",
	commit: vi.fn(),
} as never;

test("a read-only description shows its text and no text area", () => {
	const { container } = render(() => (
		<SheetDescriptionRow
			description={DESCRIPTION}
			resetKey={undefined}
			maxLength={500}
			readOnly
		/>
	));
	expect(screen.getByText("Book the room")).toBeInTheDocument();
	expect(container.querySelector("textarea")).toBeNull();
});

test("an omitted readOnly keeps the description editable", () => {
	const { container } = render(() => (
		<SheetDescriptionRow
			description={DESCRIPTION}
			resetKey={undefined}
			maxLength={500}
		/>
	));
	expect(container.querySelector("textarea")).not.toBeNull();
});

test("labelHidden passes through: the text area keeps its name, the label is hidden", () => {
	render(() => (
		<SheetDescriptionRow
			description={DESCRIPTION}
			resetKey={undefined}
			maxLength={500}
			labelHidden
		/>
	));
	expect(
		screen.getByRole("textbox", { name: "Description" })
	).toBeInTheDocument();
	expect(screen.getByText("Description")).toHaveAttribute("data-hidden");
});
