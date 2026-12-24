// @vitest-environment happy-dom
import type { SeasonalTheme, useTheme } from "@j-os/design-system";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CAROL_STORAGE_KEY } from "./carol.ts";
import { FakeAudio, made } from "./testAudio.ts";

type Theme = ReturnType<typeof useTheme>;

const CHRISTMAS: SeasonalTheme = {
	name: "christmas",
	label: "Christmas",
	icon: "ac_unit",
	edition: "christmas-2026",
};

/** How many times Santa has been asked to speak. */
function santaPlays(): number {
	return made
		.filter((audio) => audio.source.includes("santa"))
		.reduce((count, audio) => count + audio.play.mock.calls.length, 0);
}

const disposers: (() => void)[] = [];

/** The carol's element: the one made for `carol.mp3`. */
function song(): FakeAudio | undefined {
	return made.find((audio) => audio.source.includes("carol"));
}

/** Mounts a provider with `seasonal` on offer, the Christmas theme and the
 *  carol button. Modules are loaded fresh, so each test starts with no carol
 *  or sound state of its own. */
async function mountApp(
	seasonal: SeasonalTheme | undefined,
	watchShell?: (shell: HTMLElement) => void
) {
	// Solid is loaded fresh with the app, or its roots would not own it.
	const { createSignal, Show } = await import("solid-js");
	const { render } = await import("solid-js/web");
	const design = await import("@j-os/design-system");
	const { ChristmasTheme } = await import("./ChristmasTheme.tsx");
	const { CarolButton } = await import("./CarolButton.tsx");
	const { playSound } = await import("../../../shared/soundTokens.ts");
	const shell = document.createElement("div");
	shell.setAttribute(design.BRAND_SCREEN, "");
	const host = document.createElement("div");
	shell.append(host);
	document.body.append(shell);
	watchShell?.(shell);
	const [isMounted, setMounted] = createSignal(true);
	let theme: Theme | undefined;
	function Probe() {
		theme = design.useTheme();
		return null;
	}
	disposers.push(
		render(
			() => (
				<design.JFloorProvider seasonal={seasonal}>
					<Probe />
					<main>
						<Show when={isMounted()}>
							<ChristmasTheme />
						</Show>
						<CarolButton />
					</main>
				</design.JFloorProvider>
			),
			host
		)
	);
	return {
		host,
		setPreference(preference: Parameters<Theme["setPreference"]>[0]) {
			theme?.setPreference(preference);
		},
		playSound,
		preference: () => theme?.preference(),
		unmountTheme() {
			setMounted(false);
		},
	};
}

beforeEach(() => {
	vi.resetModules();
	localStorage.clear();
	document.head
		.querySelectorAll('meta[name="theme-color"]')
		.forEach((meta) => {
			meta.remove();
		});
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

describe("ChristmasTheme", () => {
	it("renders nothing while Christmas is not worn", async () => {
		const { host } = await mountApp(undefined);
		expect(host.querySelector("canvas")).toBeNull();
		expect(host.querySelector("svg")).toBeNull();
	});

	it("renders the snow and the lights while Christmas is worn", async () => {
		const { host } = await mountApp(CHRISTMAS);
		expect(host.querySelector("canvas")).not.toBeNull();
		expect(host.querySelectorAll("svg").length).toBeGreaterThan(0);
	});

	it("finds the shell it is in, and follows what happens there", async () => {
		let listened = vi.fn();
		await mountApp(CHRISTMAS, (shell) => {
			listened = vi.spyOn(shell, "addEventListener");
		});
		const types = listened.mock.calls.map(([type]) => String(type));
		expect(types).toContain("wheel");
		expect(types).toContain("click");
	});

	it("wears the seasonal theme only while it is mounted", async () => {
		const app = await mountApp(CHRISTMAS);
		expect(app.preference()).toBe("seasonal");
		app.unmountTheme();
		expect(app.preference()).toBe("system");
		expect(
			document.documentElement.getAttribute("data-seasonal-theme")
		).toBeNull();
	});

	it("puts a status bar colour first in the head while worn", async () => {
		const other = document.createElement("meta");
		other.name = "viewport";
		document.head.prepend(other);
		await mountApp(CHRISTMAS);
		const meta = document.head.querySelector('meta[name="theme-color"]');
		expect(meta?.hasAttribute("media")).toBe(false);
		expect(document.head.firstElementChild).toBe(meta);
		expect(meta?.getAttribute("content")).toBe("#cfe0e8");
		other.remove();
	});

	it("uses the dark status bar colour in the dark theme", async () => {
		vi.stubGlobal("matchMedia", (query: string) => ({
			matches: query.includes("dark"),
			addEventListener() {},
			removeEventListener() {},
		}));
		await mountApp(CHRISTMAS);
		const meta = document.head.querySelector('meta[name="theme-color"]');
		expect(meta?.getAttribute("content")).toBe("#0d2119");
	});

	it("comes back on when the theme is switched off and on again", async () => {
		const app = await mountApp(CHRISTMAS);
		app.setPreference("light");
		expect(app.host.querySelector("canvas")).toBeNull();
		expect(
			document.head.querySelector('meta[name="theme-color"]')
		).toBeNull();
		expect(song()?.pause).toHaveBeenCalledTimes(1);

		app.setPreference("seasonal");
		expect(app.host.querySelector("canvas")).not.toBeNull();
		expect(
			document.head.querySelector('meta[name="theme-color"]')
		).not.toBeNull();
		expect(song()?.play).toHaveBeenCalledTimes(2);
	});

	it("removes the status bar colour when the theme goes off", async () => {
		const app = await mountApp(CHRISTMAS);
		app.setPreference("light");
		expect(
			document.head.querySelector('meta[name="theme-color"]')
		).toBeNull();
	});

	it("starts the carol when the theme goes on, without a press", async () => {
		await mountApp(CHRISTMAS);
		expect(song()?.play).toHaveBeenCalledTimes(1);
	});

	it("keeps the carol silent when the person stopped it", async () => {
		localStorage.setItem(CAROL_STORAGE_KEY, "off");
		await mountApp(CHRISTMAS);
		expect(made).toHaveLength(0);
	});

	it("pauses the carol when the theme goes off", async () => {
		const app = await mountApp(CHRISTMAS);
		app.setPreference("light");
		expect(song()?.pause).toHaveBeenCalledTimes(1);
	});

	it("wears the Christmas sounds while worn, and takes them off after", async () => {
		const app = await mountApp(CHRISTMAS);
		app.playSound("doorOpened");
		expect(santaPlays()).toBe(1);
		app.setPreference("light");
		app.playSound("doorOpened");
		expect(santaPlays()).toBe(1);
	});
});

describe("Santa when the theme goes off", () => {
	it("stops Santa and brings the carol back to its level", async () => {
		const app = await mountApp(CHRISTMAS);
		app.playSound("doorOpened");
		expect(song()?.volume).toBeCloseTo(0.15);
		const speaker = made.find((audio) => audio.source.includes("santa"));
		app.setPreference("light");
		expect(speaker?.pause).toHaveBeenCalledTimes(1);
		expect(song()?.volume).toBeCloseTo(0.5);
	});
});

describe("CarolButton", () => {
	it("renders nothing while Christmas is not worn", async () => {
		const { host } = await mountApp(undefined);
		expect(host.querySelector("[data-carol-control]")).toBeNull();
	});

	it("renders while Christmas is worn", async () => {
		const { host } = await mountApp(CHRISTMAS);
		expect(host.querySelector("[data-carol-control]")).not.toBeNull();
	});

	it("shows Play music with the off glyph while the carol is silent", async () => {
		localStorage.setItem(CAROL_STORAGE_KEY, "off");
		const { host } = await mountApp(CHRISTMAS);
		const button = host.querySelector("[data-carol-control]");
		expect(button?.getAttribute("aria-label")).toBe("Play music");
		expect(button?.textContent).toContain("music_off");
	});

	it("shows Stop music with the note glyph while the carol plays", async () => {
		const { host } = await mountApp(CHRISTMAS);
		const button = host.querySelector("[data-carol-control]");
		expect(button?.getAttribute("aria-label")).toBe("Stop music");
		expect(button?.textContent).toContain("music_note");
	});

	it("stops the carol on a press while it plays", async () => {
		const { host } = await mountApp(CHRISTMAS);
		host.querySelector<HTMLButtonElement>("[data-carol-control]")?.click();
		expect(song()?.pause).toHaveBeenCalledTimes(1);
		expect(localStorage.getItem(CAROL_STORAGE_KEY)).toBe("off");
	});
});
