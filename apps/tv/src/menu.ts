/* eslint-disable @typescript-eslint/no-deprecated -- TV remotes report Back (10009) only through keyCode; `key` is unreliable on Tizen */
/** Remote-control menu: any key opens it, Exit leaves the app. Pure DOM, Chrome 76. */
import { ignore } from "@j-os/result";
import { Result } from "neverthrow";

const KEY_ENTER = 13;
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

export function initMenu(options: { onExit?: () => void } = {}): Menu {
	const onExit = options.onExit ?? exitApp;
	const overlay = document.createElement("div");
	overlay.className = MENU_CLASS;
	overlay.hidden = true;
	const resume = document.createElement("button");
	resume.type = "button";
	resume.textContent = "Resume";
	const exit = document.createElement("button");
	exit.type = "button";
	exit.textContent = "Exit";
	const buttons = [resume, exit];
	overlay.append(resume, exit);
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

	function open(): void {
		overlay.hidden = false;
		resume.focus();
		armIdle();
	}

	resume.addEventListener("click", close);
	exit.addEventListener("click", () => {
		close();
		onExit();
	});

	function onKeyDown(event: KeyboardEvent): void {
		if (overlay.hidden) {
			event.preventDefault();
			open();
			return;
		}
		event.preventDefault();
		armIdle();
		const index = buttons.indexOf(
			document.activeElement as HTMLButtonElement
		);
		if (event.keyCode === KEY_BACK) close();
		else if (event.keyCode === KEY_DOWN)
			buttons[Math.min(index + 1, buttons.length - 1)]?.focus();
		else if (event.keyCode === KEY_UP)
			buttons[Math.max(index - 1, 0)]?.focus();
		else if (event.keyCode === KEY_ENTER)
			buttons[Math.max(index, 0)]?.click();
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
