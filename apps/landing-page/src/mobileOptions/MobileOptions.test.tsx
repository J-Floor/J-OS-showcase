import { cleanup, fireEvent, render } from "@solidjs/testing-library";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { MobileOptions } from "./MobileOptions.tsx";

function mount(search: string) {
	window.history.replaceState(null, "", `/${search}`);
	return render(() => (
		<div data-site-root>
			<section id="mission" />
			<section id="events" />
			<section aria-labelledby="backers-title">
				<h2 id="backers-title">Backers</h2>
			</section>
			<MobileOptions />
		</div>
	));
}

const scrollIntoView = vi.fn();

beforeEach(() => {
	scrollIntoView.mockClear();
	Element.prototype.scrollIntoView = scrollIntoView;
});

afterEach(() => {
	cleanup();
	window.history.replaceState(null, "", "/");
});

it("renders no panel without ?options", () => {
	const view = mount("");
	expect(view.queryByRole("region", { name: "Mobile layout options" })).toBe(
		null
	);
	expect(view.container.firstElementChild?.hasAttribute("data-events")).toBe(
		false
	);
});

it("applies options from the URL to the site root", async () => {
	const view = mount("?options&events=b");
	await vi.waitFor(() => {
		expect(
			view.container.firstElementChild?.getAttribute("data-events")
		).toBe("b");
	});
	expect(view.container.firstElementChild?.getAttribute("data-space")).toBe(
		"a"
	);
	expect(view.getByRole("button", { name: "b", pressed: true })).toBeTruthy();
});

it("selecting a button updates the attribute, aria-pressed, URL and scrolls", async () => {
	const view = mount("?options");
	const group = await view.findByRole("group", { name: "Space" });
	const buttons = group.querySelectorAll("button");
	fireEvent.click(buttons[2]);
	const root = view.container.firstElementChild;
	expect(root?.getAttribute("data-space")).toBe("c");
	expect(buttons[2]?.getAttribute("aria-pressed")).toBe("true");
	expect(buttons[0]?.getAttribute("aria-pressed")).toBe("false");
	expect(window.location.search).toContain("options");
	expect(window.location.search).toContain("space=c");
	expect(scrollIntoView).toHaveBeenCalledWith({
		behavior: "instant",
		block: "start",
	});
});

it("hides and shows the panel", async () => {
	const view = mount("?options");
	await view.findByRole("group", { name: "Space" });
	fireEvent.click(view.getByRole("button", { name: "Hide" }));
	expect(view.queryByRole("group", { name: "Space" })).toBe(null);
	fireEvent.click(view.getByRole("button", { name: "Options" }));
	expect(view.getByRole("group", { name: "Space" })).toBeTruthy();
});
