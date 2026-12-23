import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, expect, it, vi } from "vitest";

import { storyScenes } from "../content.ts";

import { PhotoStory } from "./PhotoStory.tsx";

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

function stubMotion(isAllowed: boolean) {
	vi.stubGlobal("matchMedia", () => ({ matches: isAllowed }));
}

it("shows every story's photo, and the headline of the people", () => {
	stubMotion(false);
	render(() => <PhotoStory />);
	for (const scene of storyScenes)
		expect(
			screen.getAllByRole("img", { name: scene.photo.alt }).length
		).toBeGreaterThan(0);
	expect(screen.getAllByText(storyScenes[0].headline).length).toBeGreaterThan(
		0
	);
});

it("has no controls: the story is only scrolled", () => {
	stubMotion(false);
	render(() => <PhotoStory />);
	expect(screen.queryByRole("button")).toBeNull();
});

it("ends on the space: its title, facts and the map", () => {
	stubMotion(false);
	render(() => <PhotoStory />);
	expect(
		screen.getByRole("heading", { name: /A base to build/u })
	).toBeTruthy();
	expect(screen.getByRole("img", { name: /Map of Europe/u })).toBeTruthy();
});

it("names everyone in the opening statement", () => {
	stubMotion(false);
	render(() => <PhotoStory />);
	for (const who of [
		"Builders.",
		"Founders.",
		"Serial entrepreneurs.",
		"Researchers.",
		"Big-tech dropouts.",
	])
		expect(
			screen.getAllByText(new RegExp(who, "u")).length
		).toBeGreaterThan(0);
});

it("adds one chapter, hidden from screen readers, ringed by four pictures", () => {
	stubMotion(false);
	const { container } = render(() => <PhotoStory />);
	const chapters = container.querySelectorAll("section[aria-hidden]");
	expect(chapters).toHaveLength(1);
	expect(chapters[0]?.querySelectorAll("img")).toHaveLength(5);
});

it("goes live only when motion is allowed", () => {
	stubMotion(true);
	const { container, unmount } = render(() => <PhotoStory />);
	expect(container.querySelector("[data-live]")).toBeTruthy();
	unmount();
	stubMotion(false);
	const still = render(() => <PhotoStory />);
	expect(still.container.querySelector("[data-live]")).toBeNull();
});
