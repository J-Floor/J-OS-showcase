// @vitest-environment happy-dom
import { fireEvent } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MUSIC_STORAGE_KEY } from "./player.ts";
import { FakeAudio, made } from "./testAudio.ts";

const TRACK = "/music/track-one.mp3";

const disposers: (() => void)[] = [];

/** Mounts the music's menu item in an open menu. When `hasMusic` is set, a
 *  recording is on show first, as a theme with music does. Modules are loaded
 *  fresh, so each test starts with no music state of its own. */
async function mountMenu(
	stored: string | undefined,
	hasMusic = true
): Promise<HTMLElement | null> {
	if (stored !== undefined) localStorage.setItem(MUSIC_STORAGE_KEY, stored);
	// Solid is loaded fresh with the app, or its roots would not own it.
	const { render } = await import("solid-js/web");
	const { JFloorProvider, Menu } = await import("@j-os/design-system");
	const { MusicMenuItem } = await import("./MusicMenuItem.tsx");
	const player = await import("./player.ts");
	if (hasMusic) player.playMusic(TRACK);
	const host = document.createElement("div");
	document.body.append(host);
	disposers.push(
		render(
			() => (
				<JFloorProvider>
					<Menu.Root open>
						<Menu.Content>
							<MusicMenuItem />
						</Menu.Content>
					</Menu.Root>
				</JFloorProvider>
			),
			host
		)
	);
	return document.querySelector<HTMLElement>("[data-music-control]");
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

describe("MusicMenuItem", () => {
	it("shows no item while no music is on show", async () => {
		const item = await mountMenu(undefined, false);
		expect(item).toBeNull();
	});

	it("says Stop music with the note glyph while the music plays", async () => {
		const item = await mountMenu(undefined);
		expect(item?.textContent).toContain("Stop music");
		expect(item?.textContent).toContain("music_note");
	});

	it("says Play music with the off glyph while the music is silent", async () => {
		const item = await mountMenu("off");
		expect(item?.textContent).toContain("Play music");
		expect(item?.textContent).toContain("music_off");
	});

	it("stops the music on its own press", async () => {
		const item = await mountMenu(undefined);
		if (!item) throw new Error("no music item");
		press(item);
		await vi.waitFor(() => {
			expect(localStorage.getItem(MUSIC_STORAGE_KEY)).toBe("off");
		});
		expect(made.at(0)?.pause).toHaveBeenCalledTimes(1);
	});
});
