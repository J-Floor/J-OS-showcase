const TOKEN_KEY = "jfloor-tv-token";
const SCHEDULE_KEY = "jfloor-tv-schedule";

function read(key: string): string | null {
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}

function write(key: string, value: string): void {
	try {
		localStorage.setItem(key, value);
	} catch {
		// Unavailable storage: the TV pairs or syncs again after a restart.
	}
}

function remove(key: string): void {
	try {
		localStorage.removeItem(key);
	} catch {
		// Nothing to clear.
	}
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
	clearSchedule: () => {
		remove(SCHEDULE_KEY);
	},
};
