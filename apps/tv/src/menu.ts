/* tsgolint-disable no-deprecated -- TV remotes report Back (10009) only through keyCode; `key` is unreliable on Tizen */
/** Remote-control menu: any key opens it, Exit leaves the app. Pure DOM, Chrome 76. */
import { ignore } from "@j-os/result";
import { Result } from "neverthrow";

import { createElement } from "./dom.ts";
import type { DisplayMode } from "./storage.ts";

const KEY_ENTER = 13;
const KEY_LEFT = 37;
const KEY_RIGHT = 39;
const KEY_UP = 38;
const KEY_DOWN = 40;
const KEY_BACK = 10009;
export const IDLE_MS = 15_000;
export const MENU_CLASS = "tv-menu";

type TizenGlobal = {
	application: { getCurrentApplication: () => { exit: () => void } };
	tvinputdevice?: { registerKey: (name: string) => void };
};

function tizenApi(): TizenGlobal | undefined {
	return (globalThis as { tizen?: TizenGlobal }).tizen;
}

/** Closes the app on a Tizen TV; does nothing in a browser or a test. */
export function exitApp(): void {
	tizenApi()?.application.getCurrentApplication().exit();
}

/** Asks the TV to deliver the keys the menu needs beyond the default set. */
export function registerRemoteKeys(): void {
	const input = tizenApi()?.tvinputdevice;
	if (!input) return;
	const register = Result.fromThrowable(
		(name: string) => {
			input.registerKey(name);
		},
		(): null => null
	);
	for (const name of ["MediaPlayPause", "MediaPlay", "MediaPause"]) {
		// A key this model does not know is not worth failing the app over; each
		// key is tried on its own.
		ignore(register(name));
	}
}

export type Menu = {
	stop: () => void;
};

function makeButton(label: string): HTMLButtonElement {
	const button = createElement("button");
	button.type = "button";
	button.textContent = label;
	return button;
}

function sideDirection(keyCode: number): -1 | 1 | undefined {
	if (keyCode === KEY_LEFT) return -1;
	if (keyCode === KEY_RIGHT) return 1;
	return undefined;
}

/** Up/Down move focus (clamped at the ends); Enter presses the focused button (Resume if none). */
function navigate(buttons: HTMLButtonElement[], keyCode: number): void {
	const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
	if (keyCode === KEY_DOWN)
		buttons[Math.min(index + 1, buttons.length - 1)]?.focus();
	else if (keyCode === KEY_UP) buttons[Math.max(index - 1, 0)]?.focus();
	else if (keyCode === KEY_ENTER) buttons[Math.max(index, 0)]?.click();
}

type MenuOptions = {
	onExit?: () => void;
	/** The mode to mark as active each time the menu opens. */
	getMode?: () => DisplayMode;
	onModeChange?: (mode: DisplayMode) => void;
	/** Left (-1) / right (1) key while the menu is closed; return true to consume it instead of opening the menu. */
	onSideKey?: (direction: -1 | 1) => boolean;
};

// oxlint-disable-next-line max-lines-per-function -- one closure over the overlay, its buttons and the idle timer; splitting it would only pass them around
export function initMenu(options: MenuOptions = {}): Menu {
	const onExit = options.onExit ?? exitApp;
	const getMode = options.getMode ?? ((): DisplayMode => "slideshow");
	const overlay = document.createElement("div");
	overlay.className = MENU_CLASS;
	overlay.hidden = true;
	const resume = makeButton("Resume");
	const slideshow = makeButton("Slideshow");
	const demoButton = makeButton("Demo");
	const christmasButton = makeButton("Christmas");
	const partyButton = makeButton("Party");
	const exit = makeButton("Exit");
	const buttons = [
		resume,
		slideshow,
		demoButton,
		christmasButton,
		partyButton,
		exit,
	];
	const modeButtons = [
		[slideshow, "slideshow"],
		[demoButton, "demo"],
		[christmasButton, "christmas"],
		[partyButton, "party"],
	] as const;
	overlay.append(...buttons);
	// Outside #app: the app clears #app whenever it switches between pairing and play.
	document.body.append(overlay);

	let idle: ReturnType<typeof setTimeout> | undefined;

	function close(): void {
		if (idle !== undefined) clearTimeout(idle);
		idle = undefined;
		overlay.hidden = true;
	}

	function armIdle(): void {
		if (idle !== undefined) clearTimeout(idle);
		idle = setTimeout(close, IDLE_MS);
	}

	function markActive(): void {
		const mode = getMode();
		for (const [button, value] of modeButtons) {
			button.classList.toggle("is-active", mode === value);
			button.setAttribute("aria-pressed", String(mode === value));
		}
	}

	function open(): void {
		markActive();
		overlay.hidden = false;
		resume.focus();
		armIdle();
	}

	resume.addEventListener("click", close);
	for (const [button, mode] of modeButtons) {
		button.addEventListener("click", () => {
			close();
			options.onModeChange?.(mode);
		});
	}
	exit.addEventListener("click", () => {
		close();
		onExit();
	});

	function onKeyDown(event: KeyboardEvent): void {
		event.preventDefault();
		if (overlay.hidden) {
			const side = sideDirection(event.keyCode);
			if (side === undefined || !options.onSideKey?.(side)) open();
			return;
		}
		armIdle();
		if (event.keyCode === KEY_BACK) close();
		else navigate(buttons, event.keyCode);
	}

	document.addEventListener("keydown", onKeyDown);
	return {
		stop() {
			close();
			document.removeEventListener("keydown", onKeyDown);
			overlay.remove();
		},
	};
}
