// @vitest-environment happy-dom
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { LogFilters } from "./LogFilters.tsx";

const realScrollTo = Object.getOwnPropertyDescriptor(
	Element.prototype,
	"scrollTo"
);

beforeAll(() => {
	// happy-dom has no scrollTo; the segment and combobox call it on mount.
	Element.prototype.scrollTo = () => {};
});

afterAll(() => {
	if (realScrollTo) {
		Object.defineProperty(Element.prototype, "scrollTo", realScrollTo);
	} else {
		Reflect.deleteProperty(Element.prototype, "scrollTo");
	}
});

afterEach(() => {
	cleanup();
});

function renderFilters() {
	render(() => (
		<LogFilters url={() => ({})} people={() => []} onChange={() => {}} />
	));
}

describe("LogFilters labels", () => {
	it("the search field has no visible label but keeps its name", () => {
		renderFilters();
		expect(
			screen.getByRole("searchbox", { name: "Search the log" })
		).toBeInTheDocument();
		const label = screen.getByText("Search the log", { selector: "label" });
		expect(label).toHaveAttribute("data-hidden");
	});

	it("the page segment has no visible label but keeps its name", () => {
		renderFilters();
		expect(
			screen.getByRole("radiogroup", { name: "Page" })
		).toBeInTheDocument();
		expect(screen.queryByText("Page")).toBeNull();
	});
});
