import {
	CalendarDate,
	CalendarDateTime,
	toZoned,
} from "@internationalized/date";
import { type Accessor, createSignal, getOwner, onCleanup } from "solid-js";

import { SITE_TIMEZONE, todayIn } from "../../../../convex/lib/time.ts";

const MIDNIGHT_HOUR = 0;

/** The day in Zurich at an instant, written `YYYY-MM-DD`. The device's own zone is not used. */
export function zurichDay(now: Date): string {
	return todayIn(SITE_TIMEZONE, now.getTime());
}

/** Milliseconds from `now` to the next Zurich midnight. */
export function msToNextZurichDay(now: Date): number {
	const [year, month, day] = zurichDay(now).split("-").map(Number);
	const next = new CalendarDate(year, month, day).add({ days: 1 });
	const midnight = toZoned(
		new CalendarDateTime(next.year, next.month, next.day, MIDNIGHT_HOUR),
		SITE_TIMEZONE,
		"compatible"
	);
	return midnight.toDate().getTime() - now.getTime();
}

/**
 * The current Zurich moment. It moves on at the next Zurich midnight, and again
 * when the document comes into view on another Zurich day (a background tab's
 * timer may have been held back).
 */
export function createZurichNow(): Accessor<Date> {
	const [now, setNow] = createSignal(new Date());
	let timer: ReturnType<typeof setTimeout> | undefined;

	function schedule() {
		clearTimeout(timer);
		timer = setTimeout(refresh, msToNextZurichDay(new Date()));
	}
	function refresh() {
		setNow(new Date());
		schedule();
	}
	function onVisible() {
		if (
			document.visibilityState !== "visible" ||
			zurichDay(now()) === zurichDay(new Date())
		)
			return;
		refresh();
	}

	schedule();
	if (typeof document !== "undefined") {
		document.addEventListener("visibilitychange", onVisible);
	}
	if (getOwner()) {
		onCleanup(() => {
			clearTimeout(timer);
			if (typeof document !== "undefined") {
				document.removeEventListener("visibilitychange", onVisible);
			}
		});
	}
	return now;
}
