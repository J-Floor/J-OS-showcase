import { ignore } from "@j-os/result";
import { Result } from "neverthrow";

const TOKEN_KEY = "jfloor-tv-token";
const SCHEDULE_KEY = "jfloor-tv-schedule";
const MODE_KEY = "jfloor-tv-mode";

/** What the TV shows while paired: the synced slides, or the demo (logo, then website and LinkedIn QR codes). */
export type DisplayMode = "slideshow" | "demo";

const getItem = Result.fromThrowable(
	(key: string) => localStorage.getItem(key),
	(): null => null
);
const setItem = Result.fromThrowable(
	(key: string, value: string) => {
		localStorage.setItem(key, value);
	},
	(): null => null
);
const removeItem = Result.fromThrowable(
	(key: string) => {
		localStorage.removeItem(key);
	},
	(): null => null
);

function read(key: string): string | null {
	return getItem(key).unwrapOr(null);
}

function write(key: string, value: string): void {
	// Unavailable storage: the TV pairs or syncs again after a restart.
	ignore(setItem(key, value));
}

function remove(key: string): void {
	// Nothing to clear when storage is unavailable.
	ignore(removeItem(key));
}

/** The device token and the cached power schedule live only here; storage can be unavailable, so every call is guarded. */
export const storage = {
	getToken: () => read(TOKEN_KEY),
	setToken: (token: string) => {
		write(TOKEN_KEY, token);
	},
	clearToken: () => {
		remove(TOKEN_KEY);
	},
	getSchedule: () => read(SCHEDULE_KEY),
	setSchedule: (xml: string) => {
		write(SCHEDULE_KEY, xml);
	},
	getMode: (): DisplayMode =>
		read(MODE_KEY) === "demo" ? "demo" : "slideshow",
	setMode: (mode: DisplayMode) => {
		// Unavailable storage: the TV returns to the slideshow after a restart.
		write(MODE_KEY, mode);
	},
	clearSchedule: () => {
		remove(SCHEDULE_KEY);
	},
};
