import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, expect, it, vi } from "vitest";

import { App } from "./App.tsx";
import { stubViewport } from "./stubViewport.ts";

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

it("turns on smooth scrolling for the page", async () => {
	stubViewport(true);
	vi.spyOn(document, "readyState", "get").mockReturnValue("complete");
	const view = render(() => <App path="/contact" now={0} events={[]} />);
	await vi.waitFor(() => {
		expect(
			view.container.firstElementChild?.hasAttribute("data-smooth-scroll")
		).toBe(true);
	});
});
