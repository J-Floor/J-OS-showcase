// @vitest-environment happy-dom
import type { useTheme } from "@j-os/design-system";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FakeAudio, made } from "./engine/music/testAudio.ts";

type Theme = ReturnType<typeof useTheme>;
type Weather = { look: string; intensity: number; wind: number };

const MUSIC_STORAGE_KEY = "jf-carol";
const OFF_STORAGE_KEY = "jf-seasonal-theme-off";
const CHRISTMAS_YEAR = 2026;
const PLAIN_DAY = "2027-06-08T10:00:00Z";
const CHRISTMAS_DAY = "2026-12-20T10:00:00Z";
const SECHSELAEUTEN = "2027-04-19T10:00:00Z";
const RAIN: Weather = { look: "rain", intensity: 0.25, wind: 10 };
const SUN: Weather = { look: "sun", intensity: 0, wind: 0 };

const root = document.documentElement;
const disposers: (() => void)[] = [];

function soundsOf(name: string): FakeAudio | undefined {
	return made.find((audio) => audio.source.includes(name));
}

function santaPlays(): number {
	return soundsOf("santa")?.play.mock.calls.length ?? 0;
}

function statusBar(): string | null | undefined {
	return document.head
		.querySelector('meta[name="theme-color"]')
		?.getAttribute("content");
}

const MOST_TURNS = 200;

/** The looks come through dynamic imports, which need a few turns. Counted, not
 *  timed: the clock stands still here. */
async function settle(isDone: () => boolean): Promise<void> {
	for (let turn = 0; turn < MOST_TURNS && !isDone(); turn++)
		await new Promise((resolve) => {
			setTimeout(resolve, 10);
		});
	expect(isDone()).toBe(true);
}

/** Mounts the app's provider with the Zurich theme on `day`. Modules are loaded
 *  fresh, so each test starts with no music or sound of its own. */
async function mountApp(day: string, start?: Weather) {
	vi.setSystemTime(new Date(day));
	const { createSignal } = await import("solid-js");
	const [weather, setWeather] = createSignal<Weather | undefined>(start);
	vi.doMock("../../shared/weather.ts", () => ({ useWeather: () => weather }));
	const { BRAND_SCREEN } = await import("@j-os/design-system");
	const { renderTestApp } = await import("./testApp.tsx");
	const { playSound } = await import("../../shared/soundTokens.ts");
	const shell = document.createElement("div");
	shell.setAttribute(BRAND_SCREEN, "");
	const host = document.createElement("div");
	shell.append(host);
	document.body.append(shell);
	const [isMounted, setMounted] = createSignal(true);
	let theme: Theme | undefined;
	disposers.push(
		renderTestApp(host, {
			isMounted,
			onTheme: (control) => {
				theme = control;
			},
		})
	);
	return {
		host,
		setWeather,
		playSound,
		theme: () => theme!,
		button: () =>
			host.querySelector<HTMLButtonElement>("[data-music-control]"),
		unmountTheme: () => setMounted(false),
	};
}

beforeEach(() => {
	vi.resetModules();
	vi.useFakeTimers({ toFake: ["Date"] });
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
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.doUnmock("../../shared/weather.ts");
	document.body.replaceChildren();
});

describe("ZurichTheme", () => {
	it("wears the event from the first paint, before any weather", async () => {
		await mountApp(CHRISTMAS_DAY);
		expect(root.getAttribute("data-event")).toBe("christmas");
		expect(root.hasAttribute("data-weather")).toBe(false);
		expect(statusBar()).toBe("#cfe0e8");
	});

	it("wears the weather on a plain day, and follows it", async () => {
		const app = await mountApp(PLAIN_DAY, RAIN);
		expect(root.getAttribute("data-weather")).toBe("rain");
		expect(root.hasAttribute("data-event")).toBe(false);
		const rainIcon = app.theme().seasonal()?.icon;
		app.setWeather(SUN);
		expect(root.getAttribute("data-weather")).toBe("sun");
		expect(app.theme().seasonal()?.icon).not.toBe(rainIcon);
		app.setWeather(undefined);
		expect(root.hasAttribute("data-weather")).toBe(false);
		expect(statusBar()).toBeUndefined();
	});

	it("lets the weather fill what the event leaves empty", async () => {
		const { host } = await mountApp(SECHSELAEUTEN, RAIN);
		expect(root.getAttribute("data-event")).toBe("sechselaeuten");
		expect(root.getAttribute("data-weather")).toBe("rain");
		await settle(() => host.querySelector('[data-prop="boogg"]') !== null);
		// The clouds are the rain's: the event has no sky.
		await settle(
			() =>
				(host.querySelector("canvas ~ div")?.childElementCount ?? 0) > 0
		);
	});

	it("moves into an event at midnight in Zurich", async () => {
		await mountApp("2027-07-31T21:59:00Z", SUN);
		expect(root.hasAttribute("data-event")).toBe(false);
		vi.setSystemTime(new Date("2027-07-31T22:00:01Z"));
		document.dispatchEvent(new Event("visibilitychange"));
		expect(root.getAttribute("data-event")).toBe("nationalDay");
	});

	it("goes off with one press, stays off after a reload, events included", async () => {
		const app = await mountApp(PLAIN_DAY, RAIN);
		const plainIcon = "partly_cloudy_day";
		expect(app.theme().seasonal()?.icon).not.toBe(plainIcon);
		app.theme().setPreference("light");
		expect(app.theme().seasonal()?.icon).toBe(plainIcon);
		expect(root.hasAttribute("data-weather")).toBe(false);
		expect(app.host.querySelector("canvas")).toBeNull();
		expect(statusBar()).toBeUndefined();
		const stored = localStorage.getItem(OFF_STORAGE_KEY);
		for (const dispose of disposers.splice(0)) dispose();
		vi.resetModules();
		expect(stored).toBe("zurich");
		const later = await mountApp(CHRISTMAS_DAY, RAIN);
		expect(later.theme().preference()).toBe("light");
		expect(root.hasAttribute("data-event")).toBe(false);
		expect(made).toHaveLength(0);
	});

	it("is on for a person who had turned Christmas off or pinned Dark", async () => {
		localStorage.setItem(OFF_STORAGE_KEY, `christmas-${CHRISTMAS_YEAR}`);
		localStorage.setItem("jf-theme-preference", "dark");
		const app = await mountApp(CHRISTMAS_DAY);
		expect(app.theme().preference()).toBe("seasonal");
	});

	it("leaves pages without it as they are", async () => {
		const app = await mountApp(CHRISTMAS_DAY, RAIN);
		app.unmountTheme();
		expect(app.theme().preference()).toBe("system");
		for (const name of [
			"data-event",
			"data-weather",
			"data-seasonal-theme",
		])
			expect(root.hasAttribute(name)).toBe(false);
	});
});

describe("Christmas in the Zurich theme", () => {
	it("plays the carol without a press, and shows its button", async () => {
		const app = await mountApp(CHRISTMAS_DAY);
		await settle(() => soundsOf("carol") !== undefined);
		expect(soundsOf("carol")?.play).toHaveBeenCalledTimes(1);
		expect(app.button()?.getAttribute("aria-label")).toBe("Stop music");
		app.button()?.click();
		expect(soundsOf("carol")?.pause).toHaveBeenCalledTimes(1);
		expect(localStorage.getItem(MUSIC_STORAGE_KEY)).toBe("off");
	});

	it("keeps the carol silent when the person stopped the music", async () => {
		localStorage.setItem(MUSIC_STORAGE_KEY, "off");
		const app = await mountApp(CHRISTMAS_DAY);
		await settle(() => app.button() !== null);
		expect(app.button()?.getAttribute("aria-label")).toBe("Play music");
		expect(made).toHaveLength(0);
	});

	it("has no music button on a day without music", async () => {
		const app = await mountApp(PLAIN_DAY, RAIN);
		await settle(
			() =>
				(app.host.querySelector("canvas ~ div")?.childElementCount ??
					0) > 0
		);
		expect(app.button()).toBeNull();
	});

	it("lets Santa speak at the door while worn, and stops him after", async () => {
		const app = await mountApp(CHRISTMAS_DAY);
		await settle(() => soundsOf("carol") !== undefined);
		app.playSound("doorOpened");
		expect(santaPlays()).toBe(1);
		expect(soundsOf("carol")?.volume).toBeCloseTo(0.15);
		app.theme().setPreference("light");
		expect(soundsOf("santa")?.pause).toHaveBeenCalled();
		expect(soundsOf("carol")?.volume).toBeCloseTo(0.5);
		app.playSound("doorOpened");
		expect(santaPlays()).toBe(1);
	});
});
