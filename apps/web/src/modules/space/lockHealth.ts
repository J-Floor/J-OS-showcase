import type { FunctionReturnType } from "convex/server";

import type { api } from "../../../convex/_generated/api";

/** What the door-health action returns. `unavailable` is the offline subset;
 *  `locks` names every configured lock. */
export type DoorHealth = FunctionReturnType<typeof api.doorHealth.doorHealth>;

export type LockHealthSummary = {
	/** "online/configured", e.g. "1/2", for the tile's headline number. */
	value: string;
	/** Colours the headline number: `error` the moment any door is
	 *  unreachable. The card's own colour is the backend's `tone`. */
	tone: "neutral" | "error";
};

/**
 * Turn a raw door-health reading into what the Space-page tile shows.
 *
 * Kept pure and separate from the card so the wording and the neutral→error
 * threshold are unit-testable without standing up a Convex action or the DOM.
 */
export function lockHealthSummary(
	health: Pick<DoorHealth, "configured"> & {
		unavailable: readonly unknown[];
	}
): LockHealthSummary {
	const offline = health.unavailable;
	const value = `${String(health.configured - offline.length)}/${String(health.configured)}`;
	return offline.length === 0
		? { value, tone: "neutral" }
		: { value, tone: "error" };
}

type LockLine = {
	text: string;
	tone: "muted" | "warning" | "error";
};

type Battery = NonNullable<DoorHealth["locks"][number]["battery"]>;

function batteryText({ low, percent }: Battery): string {
	if (percent === undefined) return low ? "battery low" : "battery OK";
	return low ? `battery low, ${percent}%` : `battery ${percent}%`;
}

/** One lock's line on the card. */
export function lockLine(
	lock: Pick<DoorHealth["locks"][number], "name" | "condition" | "battery">
): LockLine {
	const { name, condition, battery } = lock;
	if (condition === "offline")
		return { text: `${name} offline`, tone: "error" };
	if (condition === "unresponsive")
		return { text: `${name} not responding`, tone: "error" };
	if (!battery) return { text: `${name} online`, tone: "muted" };
	return {
		text: `${name} online, ${batteryText(battery)}`,
		tone: battery.low ? "warning" : "muted",
	};
}
