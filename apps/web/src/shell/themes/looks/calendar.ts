/** The events and their dates, in Zurich time. Dates are inclusive. */
import {
	addDays,
	type DayRange,
	easterSunday,
	EASTER_MONDAY_OFFSET,
	fasnachtRule,
	knabenschiessenRule,
	sechselaeutenRule,
	streetParadeRule,
} from "./movableDates.ts";

/** Where two events overlap, the first in this list wins. */
export const EVENTS = [
	"newYear",
	"christmas",
	"fasnacht",
	"easter",
	"anniversary",
	"sechselaeuten",
	"nationalDay",
	"streetParade",
	"knabenschiessen",
	"halloween",
] as const;

export type EventLook = (typeof EVENTS)[number];

/** The events whose dates follow a rule each year, and may be overridden. */
type MovableEvent =
	| "fasnacht"
	| "sechselaeuten"
	| "streetParade"
	| "knabenschiessen";

/** A year's exceptions: a range here wins over the rule for that event. Empty for now. */
type DateExceptions = Partial<
	Record<number, Partial<Record<MovableEvent, DayRange>>>
>;

export const DATE_EXCEPTIONS: DateExceptions = {};

const RULES: Record<MovableEvent, (year: number) => DayRange> = {
	fasnacht: fasnachtRule,
	sechselaeuten: sechselaeutenRule,
	streetParade: streetParadeRule,
	knabenschiessen: knabenschiessenRule,
};

/** The days a movable event runs in a year: an exception if one is listed, else its rule. */
export function movableRange(
	event: MovableEvent,
	year: number,
	exceptions: DateExceptions = DATE_EXCEPTIONS
): DayRange {
	return exceptions[year]?.[event] ?? RULES[event](year);
}

const ANNIVERSARY_FOUNDING_YEAR = 2026;
const ANNIVERSARY_FIRST_YEAR = 2027;
const ANNIVERSARY_MONTH_DAY = "04-16";
const NATIONAL_DAY_MONTH_DAY = "08-01";
const HALLOWEEN_MONTH_DAY = "10-31";
const NEW_YEAR_MONTH_DAYS = ["12-31", "01-01"];
const CHRISTMAS_FIRST_MONTH_DAY = "12-01";
const CHRISTMAS_LAST_MONTH_DAY = "01-06";
/** Good Friday is two days before Easter Sunday; Easter Monday is one day after. */
const GOOD_FRIDAY_OFFSET = -2;

const YEAR_LENGTH = 4;
const MONTH_DAY_START = 5;

function inRange(day: string, range: DayRange): boolean {
	return day >= range.from && day <= range.to;
}

function yearOf(day: string): number {
	return Number(day.slice(0, YEAR_LENGTH));
}

function monthDayOf(day: string): string {
	return day.slice(MONTH_DAY_START);
}

function isEaster(day: string): boolean {
	const sunday = easterSunday(yearOf(day));
	return inRange(day, {
		from: addDays(sunday, GOOD_FRIDAY_OFFSET),
		to: addDays(sunday, EASTER_MONDAY_OFFSET),
	});
}

function isChristmas(day: string): boolean {
	const monthDay = monthDayOf(day);
	return (
		monthDay >= CHRISTMAS_FIRST_MONTH_DAY ||
		monthDay <= CHRISTMAS_LAST_MONTH_DAY
	);
}

function onMovable(event: MovableEvent, day: string): boolean {
	return inRange(day, movableRange(event, yearOf(day)));
}

/** The age the J floor anniversary shows on a day in the anniversary's year. */
export function anniversaryAge(day: string): number {
	return yearOf(day) - ANNIVERSARY_FOUNDING_YEAR;
}

/** Each event's test for a Zurich day (`YYYY-MM-DD`). */
const ON_DAY: Record<EventLook, (day: string) => boolean> = {
	newYear: (day) => NEW_YEAR_MONTH_DAYS.includes(monthDayOf(day)),
	christmas: isChristmas,
	fasnacht: (day) => onMovable("fasnacht", day),
	easter: isEaster,
	anniversary: (day) =>
		monthDayOf(day) === ANNIVERSARY_MONTH_DAY &&
		yearOf(day) >= ANNIVERSARY_FIRST_YEAR,
	sechselaeuten: (day) => onMovable("sechselaeuten", day),
	nationalDay: (day) => monthDayOf(day) === NATIONAL_DAY_MONTH_DAY,
	streetParade: (day) => onMovable("streetParade", day),
	knabenschiessen: (day) => onMovable("knabenschiessen", day),
	halloween: (day) => monthDayOf(day) === HALLOWEEN_MONTH_DAY,
};

/** The event a Zurich day (`YYYY-MM-DD`) shows, if any. */
export function eventOn(day: string): EventLook | undefined {
	return EVENTS.find((event) => ON_DAY[event](day));
}
