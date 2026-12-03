import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { exitApp, IDLE_MS, initMenu, MENU_CLASS, type Menu } from "./menu.ts";

let menu: Menu;
const onExit = vi.fn();

function press(keyCode: number): KeyboardEvent {
	const event = new KeyboardEvent("keydown", { cancelable: true });
	Object.defineProperty(event, "keyCode", { value: keyCode });
	document.dispatchEvent(event);
	return event;
}

function overlay(): HTMLElement {
	const element = document.querySelector<HTMLElement>(`.${MENU_CLASS}`);
	if (!element) throw new Error("menu missing");
	return element;
}

beforeEach(() => {
	vi.useFakeTimers();
	document.body.innerHTML = '<div id="app"></div>';
	menu = initMenu({ onExit });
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
	press(40);
	expect(document.activeElement?.textContent).toBe("Exit");
	press(40);
	expect(document.activeElement?.textContent).toBe("Exit");
	press(38);
	expect(document.activeElement?.textContent).toBe("Resume");
});

it("Enter on Exit calls onExit and closes", () => {
	press(48);
	press(40);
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
