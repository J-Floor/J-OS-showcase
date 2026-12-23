import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, expect, it, vi } from "vitest";

import { metrics } from "./content.ts";
import { Mission } from "./Mission.tsx";
import { storyScenes } from "./photos.ts";
import { stubViewport } from "./stubViewport.ts";

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

it("states the mission, its metrics and its photos", () => {
	stubViewport(false);
	render(() => <Mission />);
	const section = screen.getByRole("region", { name: "Our Mission" });
	expect(section.id).toBe("mission");
	const text = section.textContent
		.replaceAll("’", "'")
		.replaceAll(/\s+/gu, "");
	for (const line of [
		"There is no playbook for innovation. We believe in the power of ambitious people building side by side.",
		"J floor is the community of founders and builders behind the next wave of great ventures.",
		"From our base in the heart of Zurich, we research, build, ship, and raise the bar for each other.",
	])
		expect(text).toContain(line.replaceAll(/\s+/gu, ""));
	expect(section.querySelectorAll("p")).toHaveLength(3);
	for (const metric of metrics)
		expect(
			screen.getByRole("img", {
				name: `${metric.prefix}${metric.value}${metric.suffix}`,
			})
		).toBeTruthy();
	for (const scene of storyScenes)
		expect(
			screen.getAllByRole("img", { name: scene.photo.alt }).length
		).toBeGreaterThan(0);
});
