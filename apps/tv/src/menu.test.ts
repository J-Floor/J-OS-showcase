import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { exitApp, IDLE_MS, initMenu, MENU_CLASS, type Menu } from "./menu.ts";
import type { DisplayMode } from "./storage.ts";

let menu: Menu;
const onExit = vi.fn();
const onModeChange = vi.fn();
const onSideKey = vi.fn();
let mode: DisplayMode = "slideshow";

function press(keyCode: number): KeyboardEvent {
	const event = new KeyboardEvent("keydown", { cancelable: true });
	Object.defineProperty(event, "keyCode", { value: keyCode });
	document.dispatchEvent(event);
	return event;
}

function focused(): string | null | undefined {
	return document.activeElement?.textContent;
}

function overlay(): HTMLElement {
	const element = document.querySelector<HTMLElement>(`.${MENU_CLASS}`);
	if (!element) throw new Error("menu missing");
	return element;
}

beforeEach(() => {
	vi.useFakeTimers();
	document.body.innerHTML = '<div id="app"></div>';
	mode = "slideshow";
	menu = initMenu({ onExit, onModeChange, onSideKey, getMode: () => mode });
});

afterEach(() => {
	menu.stop();
	vi.useRealTimers();
	vi.resetAllMocks();
	delete (globalThis as { tizen?: unknown }).tizen;
});

it("starts hidden and opens on any key with Resume focused", () => {
	expect(overlay().hidden).toBe(true);
	const event = press(48);
	expect(event.defaultPrevented).toBe(true);
	expect(overlay().hidden).toBe(false);
	expect(document.activeElement?.textContent).toBe("Resume");
});

it("moves focus with down and up and stops at the ends", () => {
	press(48);
	for (const label of [
		"Slideshow",
		"Demo",
		"Christmas",
		"Party",
		"Exit",
		"Exit",
	]) {
		press(40);
		expect(focused()).toBe(label);
	}
	press(38);
	expect(focused()).toBe("Party");
	for (let index = 0; index < 6; index += 1) press(38);
	expect(focused()).toBe("Resume");
});

it("Enter on Exit calls onExit and closes", () => {
	press(48);
	for (let index = 0; index < 5; index += 1) press(40);
	press(13);
	expect(onExit).toHaveBeenCalledTimes(1);
	expect(overlay().hidden).toBe(true);
});

it("Enter on Resume closes without exiting", () => {
	press(48);
	press(13);
	expect(onExit).not.toHaveBeenCalled();
	expect(overlay().hidden).toBe(true);
});

it("Enter on Demo selects it and closes the menu", () => {
	press(48);
	press(40);
	press(40);
	press(13);
	expect(onModeChange).toHaveBeenCalledExactlyOnceWith("demo");
	expect(onExit).not.toHaveBeenCalled();
	expect(overlay().hidden).toBe(true);
});

it("Enter on Christmas and Party selects them and closes the menu", () => {
	press(48);
	for (let index = 0; index < 3; index += 1) press(40);
	press(13);
	expect(onModeChange).toHaveBeenLastCalledWith("christmas");
	expect(overlay().hidden).toBe(true);
	press(48);
	for (let index = 0; index < 4; index += 1) press(40);
	press(13);
	expect(onModeChange).toHaveBeenLastCalledWith("party");
	expect(overlay().hidden).toBe(true);
	expect(onExit).not.toHaveBeenCalled();
});

it("marks Christmas and Party when they are the current mode", () => {
	mode = "party";
	press(48);
	expect(overlay().querySelector(".is-active")?.textContent).toBe("Party");
	press(10009);
	mode = "christmas";
	press(48);
	expect(overlay().querySelector(".is-active")?.textContent).toBe(
		"Christmas"
	);
});

it("Enter on Slideshow selects it", () => {
	mode = "demo";
	press(48);
	press(40);
	press(13);
	expect(onModeChange).toHaveBeenCalledExactlyOnceWith("slideshow");
});

it("marks the current mode each time the menu opens", () => {
	function active(): string[] {
		return [...overlay().querySelectorAll(".is-active")].map(
			(button) => button.textContent
		);
	}
	press(48);
	expect(active()).toEqual(["Slideshow"]);
	press(10009);
	mode = "demo";
	press(48);
	expect(active()).toEqual(["Demo"]);
	expect(overlay().querySelector('[aria-pressed="true"]')?.textContent).toBe(
		"Demo"
	);
});

it("Back closes the open menu", () => {
	press(48);
	press(10009);
	expect(overlay().hidden).toBe(true);
});

it("closes itself after the idle timeout, and a key press restarts it", () => {
	press(48);
	vi.advanceTimersByTime(IDLE_MS - 1);
	press(40);
	vi.advanceTimersByTime(IDLE_MS - 1);
	expect(overlay().hidden).toBe(false);
	vi.advanceTimersByTime(1);
	expect(overlay().hidden).toBe(true);
});

it("survives #app being cleared", () => {
	const app = document.querySelector("#app");
	if (app) app.textContent = "";
	expect(document.querySelector(`.${MENU_CLASS}`)).not.toBeNull();
});

it("exitApp calls tizen when present and is a no-op otherwise", () => {
	expect(() => {
		exitApp();
	}).not.toThrow();
	const exit = vi.fn();
	(globalThis as { tizen?: unknown }).tizen = {
		application: { getCurrentApplication: () => ({ exit }) },
	};
	exitApp();
	expect(exit).toHaveBeenCalledTimes(1);
});

it("offers left and right to the demo first, and opens the menu only if they are not consumed", () => {
	onSideKey.mockReturnValueOnce(true).mockReturnValueOnce(false);
	press(39);
	expect(onSideKey).toHaveBeenLastCalledWith(1);
	expect(overlay().hidden).toBe(true);
	press(37);
	expect(onSideKey).toHaveBeenLastCalledWith(-1);
	expect(overlay().hidden).toBe(false);
});

it("ignores left and right while the menu is open", () => {
	press(48);
	press(39);
	expect(onSideKey).not.toHaveBeenCalled();
	expect(overlay().hidden).toBe(false);
});
