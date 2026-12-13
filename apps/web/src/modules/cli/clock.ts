import { createSignal, onCleanup, type Accessor } from "solid-js";

import { LOCALE, SITE_TIMEZONE } from "../../../convex/lib/time.ts";
import { MS_PER_SECOND } from "../../shared/time.ts";

const clockFormat = new Intl.DateTimeFormat(LOCALE, {
	hour: "2-digit",
	minute: "2-digit",
	timeZone: SITE_TIMEZONE,
});

/** A clock time in the site's zone (Europe/Zurich), as HH:MM. */
export function clockTime(ms: number): string {
	return clockFormat.format(ms);
}

/** Whole seconds from `then` to `now`, never negative. */
export function secondsSince(then: number, now: number): number {
	return Math.max(0, Math.floor((now - then) / MS_PER_SECOND));
}

/** The current time, refreshed every second until the owner unmounts. */
export function useNow(): Accessor<number> {
	const [now, setNow] = createSignal(Date.now());
	const timer = setInterval(() => {
		setNow(Date.now());
	}, MS_PER_SECOND);
	onCleanup(() => {
		clearInterval(timer);
	});
	return now;
}
