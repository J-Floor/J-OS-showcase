import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, expect, it } from "vitest";

import { SpaceLayer } from "./Space.tsx";
import { spaceCopy } from "./spaceCopy.ts";

afterEach(() => {
	cleanup();
});

it("says everything the section has to say", () => {
	render(() => <SpaceLayer />);
	expect(screen.getByRole("heading", { name: spaceCopy.title })).toBeTruthy();
	expect(screen.getByText(spaceCopy.intro)).toBeTruthy();
	for (const group of spaceCopy.groups) {
		expect(screen.getByRole("heading", { name: group.title })).toBeTruthy();
		expect(screen.getByText(group.text)).toBeTruthy();
	}
});

it("draws the map once, with connections from across Europe leading to Zurich", () => {
	const { container } = render(() => <SpaceLayer />);
	const map = screen.getByRole("img", { name: /Map of Europe/u });
	expect(map.getAttribute("aria-label")).toContain("Zurich");
	expect(map.querySelectorAll("canvas")).toHaveLength(1);
	expect(container.querySelectorAll("text")).toHaveLength(0);
});
