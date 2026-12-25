import { fireEvent, render, screen } from "@solidjs/testing-library";
import { Show, createSignal, onCleanup } from "solid-js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { JFloorProvider, useTheme } from "../../JFloorProvider.tsx";
import type { SeasonalTheme } from "../../themePreference.ts";

import { ThemeSwitch } from "./ThemeSwitch.tsx";

const HARVEST: SeasonalTheme = {
	name: "harvest",
	label: "Harvest",
	icon: "star",
	edition: "harvest-2030",
};

/** Wears the seasonal theme for as long as it is mounted. */
function Wearer() {
	onCleanup(useTheme().wearSeasonal());
	return null;
}

function renderSwitch(
	seasonal?: SeasonalTheme,
	{ isWorn = true } = {}
): HTMLElement {
	render(() => (
		<JFloorProvider seasonal={seasonal}>
			<Show when={isWorn}>
				<Wearer />
			</Show>
			<ThemeSwitch />
		</JFloorProvider>
	));
	return screen.getByRole("button");
}

function glyph(button: HTMLElement): HTMLElement | null | undefined {
	return button.querySelector("[data-icon]")?.parentElement;
}

describe("ThemeSwitch", () => {
	beforeEach(() => {
		localStorage.clear();
	});
	afterEach(() => {
		document.documentElement.removeAttribute("data-theme");
	});

	it("starts on System, naming what a press does next", () => {
		const button = renderSwitch();
		expect(button).toHaveTextContent("brightness_auto");
		expect(button).toHaveAccessibleName("Switch to light theme");
	});

	it("cycles System, Light, Dark, then System, glyph and label together", () => {
		const button = renderSwitch();
		const seen: [string | null, string | null][] = [];
		for (let press = 0; press < 3; press++) {
			fireEvent.click(button);
			seen.push([button.textContent, button.getAttribute("aria-label")]);
		}
		expect(seen).toEqual([
			["light_mode", "Switch to dark theme"],
			["dark_mode", "Switch to system theme"],
			["brightness_auto", "Switch to light theme"],
		]);
	});

	it("does not animate the glyph on first render", () => {
		const button = renderSwitch();
		expect(glyph(button)).not.toHaveAttribute("data-animated");
	});

	it("animates the glyph a press brings in", () => {
		const button = renderSwitch();
		fireEvent.click(button);
		expect(glyph(button)).toHaveAttribute("data-animated");
	});

	it("starts on the seasonal theme, naming System as the next press", () => {
		const button = renderSwitch(HARVEST);
		expect(button).toHaveTextContent("star");
		expect(button).toHaveAccessibleName("Switch to system theme");
	});

	it("names the seasonal theme from Dark", () => {
		localStorage.setItem("jf-seasonal-theme-off", "harvest-2030");
		localStorage.setItem("jf-theme-preference", "dark");
		const button = renderSwitch(HARVEST);
		expect(button).toHaveTextContent("dark_mode");
		expect(button).toHaveAccessibleName("Switch to Harvest theme");
	});

	it("names the stored Dark as the first way out of the seasonal theme", () => {
		localStorage.setItem("jf-theme-preference", "dark");
		const button = renderSwitch(HARVEST);
		expect(button).toHaveAccessibleName("Switch to dark theme");
		fireEvent.click(button);
		expect(button).toHaveTextContent("dark_mode");
		expect(button).toHaveAccessibleName("Switch to Harvest theme");
		fireEvent.click(button);
		expect(button).toHaveAccessibleName("Switch to system theme");
	});

	it("does not name a theme that nothing wears", () => {
		localStorage.setItem("jf-theme-preference", "dark");
		const button = renderSwitch(HARVEST, { isWorn: false });
		expect(button).toHaveTextContent("dark_mode");
		expect(button).toHaveAccessibleName("Switch to system theme");
	});

	it("does not animate the glyph when the theme is first worn after the switch mounts", () => {
		render(() => (
			<JFloorProvider seasonal={HARVEST}>
				<ThemeSwitch />
				<Wearer />
			</JFloorProvider>
		));
		const button = screen.getByRole("button");
		expect(button).toHaveTextContent("star");
		expect(button).toHaveAccessibleName("Switch to system theme");
		expect(glyph(button)).not.toHaveAttribute("data-animated");
	});
});

describe("ThemeSwitch with a changed icon", () => {
	beforeEach(() => {
		localStorage.clear();
	});
	afterEach(() => {
		document.documentElement.removeAttribute("data-theme");
	});

	it("shows a changed icon on the same button, without remount or preference change", () => {
		const [icon, setIcon] = createSignal("star");
		render(() => (
			<JFloorProvider seasonal={{ ...HARVEST, icon: icon() }}>
				<Wearer />
				<ThemeSwitch />
			</JFloorProvider>
		));
		const button = screen.getByRole("button");
		expect(button).toHaveTextContent("star");
		const label = button.getAttribute("aria-label");
		setIcon("grade");
		expect(screen.getByRole("button")).toBe(button);
		expect(button).toHaveTextContent("grade");
		expect(button).not.toHaveTextContent("star");
		expect(button.getAttribute("aria-label")).toBe(label);
	});
});
