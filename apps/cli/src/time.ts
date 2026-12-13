// Times are shown in the space's zone, absolute. JSON carries ISO 8601 with the zone's offset.
// apps/cli cannot import apps/web: keep this in step with SITE_TIMEZONE in apps/web/convex/lib/time.ts.
const SITE_TIME_ZONE = "Europe/Zurich";

const TWO_DIGITS = 2;
const MS_PER_SECOND = 1000;
const MINUTES_PER_HOUR = 60;
const MS_PER_MINUTE = 60_000;

const clockFormat = new Intl.DateTimeFormat("en-GB", {
	timeZone: SITE_TIME_ZONE,
	hour: "2-digit",
	minute: "2-digit",
	hourCycle: "h23",
});

const dayFormat = new Intl.DateTimeFormat("en-GB", {
	timeZone: SITE_TIME_ZONE,
	day: "numeric",
	month: "short",
	year: "numeric",
});

const partsFormat = new Intl.DateTimeFormat("en-GB", {
	timeZone: SITE_TIME_ZONE,
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
	hour: "2-digit",
	minute: "2-digit",
	second: "2-digit",
	hourCycle: "h23",
});

/** "14:12" in the site's zone. */
export function zurichClock(date: Date): string {
	return clockFormat.format(date);
}

/** "14:12 Zurich time". */
export function zurichTime(date: Date): string {
	return `${zurichClock(date)} Zurich time`;
}

/** "12 Dec 2026, 14:12 Zurich time". */
export function zurichDateTime(date: Date): string {
	return `${dayFormat.format(date)}, ${zurichTime(date)}`;
}

function pad(value: number): string {
	return String(value).padStart(TWO_DIGITS, "0");
}

/** "2026-12-12T14:12:00+01:00": the wall clock in the site's zone with its offset. */
export function zurichIso(date: Date): string {
	const parts = new Map(
		partsFormat.formatToParts(date).map((part) => [part.type, part.value])
	);
	function field(name: Intl.DateTimeFormatPartTypes): number {
		return Number(parts.get(name));
	}
	const wallAsUtc = Date.UTC(
		field("year"),
		field("month") - 1,
		field("day"),
		field("hour"),
		field("minute"),
		field("second")
	);
	const wholeSecondMs = date.getTime() - (date.getTime() % MS_PER_SECOND);
	const offsetMinutes = Math.round(
		(wallAsUtc - wholeSecondMs) / MS_PER_MINUTE
	);
	const sign = offsetMinutes < 0 ? "-" : "+";
	const absolute = Math.abs(offsetMinutes);
	const offset = `${sign}${pad(Math.floor(absolute / MINUTES_PER_HOUR))}:${pad(absolute % MINUTES_PER_HOUR)}`;
	return `${field("year")}-${pad(field("month"))}-${pad(field("day"))}T${pad(field("hour"))}:${pad(field("minute"))}:${pad(field("second"))}${offset}`;
}
