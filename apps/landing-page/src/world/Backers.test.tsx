import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, expect, it } from "vitest";

import { partners } from "../partners.ts";

import { Backers } from "./Backers.tsx";

afterEach(() => {
	cleanup();
});

it("names every partner once, in two lists", () => {
	render(() => <Backers />);
	expect(
		screen.getByRole("heading", {
			name: "World-class ambition. Global reach.",
		})
	).toBeTruthy();
	for (const name of ["Sponsors", "Event partners"])
		expect(screen.getByRole("heading", { name })).toBeTruthy();
	// The looping copy is hidden from assistive technology, so each partner is one link.
	expect(screen.getAllByRole("link")).toHaveLength(partners.length);
	expect(screen.getAllByRole("img")).toHaveLength(partners.length);
});

it("links every partner to its own site", () => {
	render(() => <Backers />);
	for (const partner of partners)
		expect(
			screen
				.getByRole("link", { name: partner.name })
				.getAttribute("href")
		).toBe(partner.url);
});
