import { ignore } from "@j-os/result";
import { Result } from "neverthrow";

const TOKEN_KEY = "jfloor-tv-token";
const SCHEDULE_KEY = "jfloor-tv-schedule";
const MODE_KEY = "jfloor-tv-mode";

/** The two sets of ambient layouts; each remembers its own layout. */
export const SCENE_SETS = ["christmas", "party"] as const;
export type SceneSet = (typeof SCENE_SETS)[number];

const MODES = ["slideshow", "demo", ...SCENE_SETS] as const;
/** What the TV shows while paired: the synced slides, the demo (logo, then QR codes), or an ambient scene set. */
export type DisplayMode = (typeof MODES)[number];
const SCENE_KEY_PREFIX = "jfloor-tv-scene-";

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
	getMode: (): DisplayMode => {
		const raw = read(MODE_KEY);
		return MODES.find((mode) => mode === raw) ?? "slideshow";
	},
	setMode: (mode: DisplayMode) => {
		// Unavailable storage: the TV returns to the slideshow after a restart.
		write(MODE_KEY, mode);
	},
	/** The remembered layout of a set; `count` is how many layouts it has. Anything else reads as the first. */
	getSceneIndex: (set: SceneSet, count: number): number => {
		const raw = read(SCENE_KEY_PREFIX + set) ?? "";
		const index = /^\d+$/.test(raw) ? Number(raw) : -1;
		return index >= 0 && index < count ? index : 0;
	},
	setSceneIndex: (set: SceneSet, index: number) => {
		// Unavailable storage: the set opens on its first layout after a restart.
		write(SCENE_KEY_PREFIX + set, String(index));
	},
	clearSchedule: () => {
		remove(SCHEDULE_KEY);
	},
};
