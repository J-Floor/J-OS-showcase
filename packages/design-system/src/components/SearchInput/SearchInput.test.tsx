import { fireEvent, render, screen } from "@solidjs/testing-library";
import { createSignal } from "solid-js";

import { LANDING } from "../../utils/landing.ts";

import { SearchInput } from "./SearchInput.tsx";

function Harness() {
	const [query, setQuery] = createSignal("");
	return (
		<SearchInput
			label="Search rules"
			labelHidden
			value={query()}
			onValueChange={setQuery}
		/>
	);
}

test("reports typed text as a plain string", () => {
	let got = "";
	render(() => (
		<SearchInput
			label="Q"
			labelHidden
			value=""
			onValueChange={(value) => (got = value)}
		/>
	));
	fireEvent.input(screen.getByRole("searchbox"), {
		target: { value: "dish" },
	});
	expect(got).toBe("dish");
});

test("shows the search icon", () => {
	render(() => (
		<SearchInput label="Q" labelHidden value="" onValueChange={() => {}} />
	));
	const icon = document.querySelector("[data-icon]");
	expect(icon).toHaveTextContent("search");
});

test("hands the input element to a consumer ref", () => {
	let element: HTMLInputElement | undefined;
	render(() => (
		<SearchInput
			label="Q"
			labelHidden
			value=""
			ref={(input: HTMLInputElement) => (element = input)}
			onValueChange={() => {}}
		/>
	));
	expect(element).toBe(screen.getByRole("searchbox"));
});

test("applies a consumer class alongside its own", () => {
	render(() => (
		<SearchInput
			label="Q"
			labelHidden
			value=""
			class="consumer"
			onValueChange={() => {}}
		/>
	));
	const cls = screen.getByRole("searchbox").closest(".consumer")?.className;
	expect(cls).toBeDefined();
	expect(cls?.split(/\s+/).length).toBeGreaterThan(1);
});

test("offers a clear button only once there is something to clear", () => {
	render(() => <Harness />);
	expect(screen.queryByLabelText("Clear search")).toBeNull();
	fireEvent.input(screen.getByRole("searchbox"), {
		target: { value: "dish" },
	});
	fireEvent.click(screen.getByLabelText("Clear search"));
	expect(screen.getByRole("searchbox")).toHaveValue("");
	expect(screen.queryByLabelText("Clear search")).toBeNull();
});

test("clearing puts the caret back in the field", () => {
	render(() => <Harness />);
	fireEvent.input(screen.getByRole("searchbox"), { target: { value: "x" } });
	fireEvent.click(screen.getByLabelText("Clear search"));
	expect(screen.getByRole("searchbox")).toHaveFocus();
});

test("the field passes a landing mark through to the input", () => {
	const attributes = { [LANDING]: "header" };
	render(() => (
		<SearchInput
			label="Search rules"
			labelHidden
			value=""
			onValueChange={() => {}}
			{...attributes}
		/>
	));
	expect(screen.getByRole("searchbox")).toHaveAttribute(LANDING, "header");
});
