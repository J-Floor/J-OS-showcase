// @vitest-environment happy-dom
import type { SeasonalTheme } from "@j-os/design-system";
import { fireEvent } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CAROL_STORAGE_KEY } from "./carol.ts";
import { FakeAudio, made } from "./testAudio.ts";

const CHRISTMAS: SeasonalTheme = {
	name: "christmas",
	label: "Christmas",
	icon: "ac_unit",
	edition: "christmas-2026",
};

const disposers: (() => void)[] = [];

/** Mounts a provider with Christmas on offer, the theme, and the carol's menu
 *  item in an open menu. Modules are loaded fresh, so each test starts with no
 *  carol state of its own. */
async function mountMenu(stored: string | undefined): Promise<HTMLElement> {
	if (stored !== undefined) localStorage.setItem(CAROL_STORAGE_KEY, stored);
	// Solid is loaded fresh with the app, or its roots would not own it.
	const { render } = await import("solid-js/web");
	const { JFloorProvider, Menu } = await import("@j-os/design-system");
	const { CarolMenuItem } = await import("./CarolMenuItem.tsx");
	const { ChristmasTheme } = await import("./ChristmasTheme.tsx");
	const host = document.createElement("div");
	document.body.append(host);
	disposers.push(
		render(
			() => (
				<JFloorProvider seasonal={CHRISTMAS}>
					<ChristmasTheme />
					<Menu.Root open>
						<Menu.Content>
							<CarolMenuItem />
						</Menu.Content>
					</Menu.Root>
				</JFloorProvider>
			),
			host
		)
	);
	const item = document.querySelector<HTMLElement>("[data-carol-control]");
	if (!item) throw new Error("no carol item");
	return item;
}

function press(item: HTMLElement): void {
	fireEvent.pointerMove(item);
	fireEvent.pointerDown(item, { button: 0, pointerType: "mouse" });
	fireEvent.pointerUp(item, { button: 0, pointerType: "mouse" });
	fireEvent.click(item);
}

beforeEach(() => {
	vi.resetModules();
	localStorage.clear();
	made.length = 0;
	vi.stubGlobal("Audio", FakeAudio);
	vi.stubGlobal("matchMedia", () => ({
		matches: false,
		addEventListener() {},
		removeEventListener() {},
	}));
});

afterEach(() => {
	for (const dispose of disposers.splice(0)) dispose();
	vi.unstubAllGlobals();
	document.body.replaceChildren();
});

describe("CarolMenuItem", () => {
	it("says Stop music with the note glyph while the carol plays", async () => {
		const item = await mountMenu(undefined);
		expect(item.textContent).toContain("Stop music");
		expect(item.textContent).toContain("music_note");
	});

	it("says Play music with the off glyph while the carol is silent", async () => {
		const item = await mountMenu("off");
		expect(item.textContent).toContain("Play music");
		expect(item.textContent).toContain("music_off");
	});

	it("stops the carol on its own press", async () => {
		press(await mountMenu(undefined));
		await vi.waitFor(() => {
			expect(localStorage.getItem(CAROL_STORAGE_KEY)).toBe("off");
		});
		expect(made.at(0)?.pause).toHaveBeenCalledTimes(1);
	});
});
