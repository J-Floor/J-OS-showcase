/** The dates of the moving events, worked out by rule for any year. Zurich days, `YYYY-MM-DD`. */
import { ISO_DATE_LENGTH, pad } from "../../../../convex/lib/time.ts";

/** A run of days, both ends inclusive. */
export type DayRange = { from: string; to: string };

const FIRST_DAY_OFFSET = 1;
const WEEK_DAYS = 7;

const MONDAY = 1;
const SATURDAY = 6;
const FIRST_WEEK = 1;
const SECOND_WEEK = 2;
const THIRD_WEEK = 3;
const APRIL = 4;
const AUGUST = 8;
const SEPTEMBER = 9;

const ASH_WEDNESDAY_BEFORE_EASTER = 46;
const FASNACHT_FIRST_OFFSET = 2;
const FASNACHT_LAST_OFFSET = 4;
/** Easter Monday is the day after Easter Sunday. */
export const EASTER_MONDAY_OFFSET = 1;
const KNABENSCHIESSEN_LAST_OFFSET = 2;
const DAY_BEFORE = -1;

// The anonymous Gregorian algorithm for Easter Sunday.
const METONIC_CYCLE = 19;
const CENTURY = 100;
const LEAP_DIVISOR = 4;
const LUNAR_CORRECTION_BASE = 8;
const SOLAR_CORRECTION_DIVISOR = 25;
const EPACT_DIVISOR = 3;
const EPACT_OFFSET = 15;
const LUNAR_MONTH_DAYS = 30;
const WEEKDAY_BASE = 32;
const SHIFT_DIVISOR = 451;
const SHIFT_EPACT_FACTOR = 11;
const SHIFT_WEEKDAY_FACTOR = 22;
const MONTH_DIVISOR = 31;
const MONTH_BASE = 114;

/** Easter Sunday of a Gregorian year, as `YYYY-MM-DD`. */
export function easterSunday(year: number): string {
	const goldenIndex = year % METONIC_CYCLE;
	const century = Math.floor(year / CENTURY);
	const yearInCentury = year % CENTURY;
	const centuryLeaps = Math.floor(century / LEAP_DIVISOR);
	const centuryRemainder = century % LEAP_DIVISOR;
	const lunarCorrection = Math.floor(
		(century + LUNAR_CORRECTION_BASE) / SOLAR_CORRECTION_DIVISOR
	);
	const solarCorrection = Math.floor(
		(century - lunarCorrection + FIRST_DAY_OFFSET) / EPACT_DIVISOR
	);
	const epact =
		(METONIC_CYCLE * goldenIndex +
			century -
			centuryLeaps -
			solarCorrection +
			EPACT_OFFSET) %
		LUNAR_MONTH_DAYS;
	const quadrennial = Math.floor(yearInCentury / LEAP_DIVISOR);
	const leapRemainder = yearInCentury % LEAP_DIVISOR;
	const weekday =
		(WEEKDAY_BASE +
			2 * centuryRemainder +
			2 * quadrennial -
			epact -
			leapRemainder) %
		WEEK_DAYS;
	const shift = Math.floor(
		(goldenIndex +
			SHIFT_EPACT_FACTOR * epact +
			SHIFT_WEEKDAY_FACTOR * weekday) /
			SHIFT_DIVISOR
	);
	const monthSum = epact + weekday - WEEK_DAYS * shift + MONTH_BASE;
	const month = Math.floor(monthSum / MONTH_DIVISOR);
	const day = (monthSum % MONTH_DIVISOR) + FIRST_DAY_OFFSET;
	return `${year}-${pad(month)}-${pad(day)}`;
}

/** The day `offset` days from `day` (`YYYY-MM-DD`), counted in UTC so no device zone applies. */
export function addDays(day: string, offset: number): string {
	const date = new Date(`${day}T00:00:00Z`);
	date.setUTCDate(date.getUTCDate() + offset);
	return date.toISOString().slice(0, ISO_DATE_LENGTH);
}

/**
 * The nth weekday of a month (`weekday`: 0 is Sunday, 6 is Saturday; `month`
 * 1 to 12), as `YYYY-MM-DD`.
 */
export function nthWeekday(
	year: number,
	month: number,
	weekday: number,
	nth: number
): string {
	const firstOfMonth = new Date(
		Date.UTC(year, month - FIRST_DAY_OFFSET, FIRST_DAY_OFFSET)
	);
	const firstWeekday = firstOfMonth.getUTCDay();
	const offset = (weekday - firstWeekday + WEEK_DAYS) % WEEK_DAYS;
	const dayOfMonth =
		FIRST_DAY_OFFSET + offset + WEEK_DAYS * (nth - FIRST_WEEK);
	return `${year}-${pad(month)}-${pad(dayOfMonth)}`;
}

/** Fasnacht: the Friday to Sunday after Ash Wednesday. */
export function fasnachtRule(year: number): DayRange {
	const ashWednesday = addDays(
		easterSunday(year),
		-ASH_WEDNESDAY_BEFORE_EASTER
	);
	return {
		from: addDays(ashWednesday, FASNACHT_FIRST_OFFSET),
		to: addDays(ashWednesday, FASNACHT_LAST_OFFSET),
	};
}

/**
 * Sechseläuten: the Sunday and the third Monday of April. When that Monday is
 * Easter Monday, the Monday a week later and its Sunday.
 */
export function sechselaeutenRule(year: number): DayRange {
	const easterMonday = addDays(easterSunday(year), EASTER_MONDAY_OFFSET);
	const thirdMonday = nthWeekday(year, APRIL, MONDAY, THIRD_WEEK);
	const monday =
		thirdMonday === easterMonday
			? addDays(thirdMonday, WEEK_DAYS)
			: thirdMonday;
	return { from: addDays(monday, DAY_BEFORE), to: monday };
}

/** Street Parade: the second Saturday of August. */
export function streetParadeRule(year: number): DayRange {
	const saturday = nthWeekday(year, AUGUST, SATURDAY, SECOND_WEEK);
	return { from: saturday, to: saturday };
}

/** Knabenschiessen: the Saturday to Monday from the second Saturday of September. */
export function knabenschiessenRule(year: number): DayRange {
	const saturday = nthWeekday(year, SEPTEMBER, SATURDAY, SECOND_WEEK);
	return {
		from: saturday,
		to: addDays(saturday, KNABENSCHIESSEN_LAST_OFFSET),
	};
}
