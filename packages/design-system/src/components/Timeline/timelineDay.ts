import { type Accessor, createSignal } from "solid-js";

import { dayKey } from "./timelineItems.ts";
import { formatDate } from "./TimelineRow.tsx";

/** The start of the local calendar day `days` away from the one `at` falls on.
 *  The date is taken apart and rebuilt from its parts, not moved by 24 hours,
 *  so a day of 23 or 25 hours (DST) still lands on the right calendar day. */
function dayStartFrom(at: number, days: number): number {
	const date = new Date(at);
	return new Date(
		date.getFullYear(),
		date.getMonth(),
		date.getDate() + days
	).getTime();
}

/** A day header's text: "Today" and "Yesterday" for the two local calendar days
 *  before `now`, else the date (`formatDate`). Days are compared as the rail
 *  groups them (`dayKey`). */
export function dayLabel(at: number, now: number): string {
	const day = dayKey(at);
	if (day === dayKey(now)) return "Today";
	if (day === dayKey(dayStartFrom(now, -1))) return "Yesterday";
	return formatDate(at);
}

/** A clock that reads the current time and advances at each local midnight, so
 *  a day header that said "Today" says "Yesterday" once that day has passed.
 *  The timer is armed for the next midnight and re-armed after each run.
 *  `stop` cancels the pending timer. */
export function createTodayClock(): {
	now: Accessor<number>;
	stop: () => void;
} {
	const [now, setNow] = createSignal(Date.now());
	let timer: ReturnType<typeof setTimeout> | undefined;
	function arm(): void {
		timer = setTimeout(
			() => {
				setNow(Date.now());
				arm();
			},
			dayStartFrom(Date.now(), 1) - Date.now()
		);
	}
	arm();
	return {
		now,
		stop: () => {
			clearTimeout(timer);
		},
	};
}

let shared: ReturnType<typeof createTodayClock> | undefined;

/** The one clock the day headers share. It starts on first read, so no timer
 *  runs until a timeline shows a day header. */
export function todayClock(): Accessor<number> {
	shared ??= createTodayClock();
	return shared.now;
}

/** Stops the shared clock's timer and forgets it: the next read starts a fresh
 *  clock from the current time. The design-system test setup calls it before
 *  and after each test, so no test shares a clock. */
export function resetTodayClockForTests(): void {
	shared?.stop();
	shared = undefined;
}
