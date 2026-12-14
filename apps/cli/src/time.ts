// Times are shown in the site's zone, absolute. The zone is the manifest's `siteTimeZone` (the server's
// SITE_TIMEZONE), so every function here takes it. JSON carries ISO 8601 with the zone's offset.

const TWO_DIGITS = 2;
const MS_PER_SECOND = 1000;
const MINUTES_PER_HOUR = 60;
const MS_PER_MINUTE = 60_000;
const ZONE_SEPARATOR = "/";

const clockOptions: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
const dayOptions: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" };
const partsOptions: Intl.DateTimeFormatOptions = {
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
	hour: "2-digit",
	minute: "2-digit",
	second: "2-digit",
	hourCycle: "h23",
};

// A date-only value is UTC midnight of its day, so it reads in UTC, not in the site's zone.
const dateOnlyFormat = new Intl.DateTimeFormat("en-GB", {
	timeZone: "UTC",
	day: "numeric",
	month: "short",
	year: "numeric",
});

function formatIn(zone: string, options: Intl.DateTimeFormatOptions, date: Date): string {
	return new Intl.DateTimeFormat("en-GB", { timeZone: zone, ...options }).format(date);
}

/** "12 Dec 2026": the calendar day of a date-only value (a UTC-midnight instant). */
export function dateOnly(date: Date): string {
	return dateOnlyFormat.format(date);
}

/** "14:12" in the site's zone. */
export function zoneClock(date: Date, zone: string): string {
	return formatIn(zone, clockOptions, date);
}

/** The zone's name for a reader: its city, from the zone id (`Europe/Zurich` reads `Zurich`). */
export function zoneCity(zone: string): string {
	const city = zone.split(ZONE_SEPARATOR).pop() ?? zone;
	return city.replaceAll("_", " ");
}

/** "14:12 Zurich time". */
export function zoneTime(date: Date, zone: string): string {
	return `${zoneClock(date, zone)} ${zoneCity(zone)} time`;
}

/** "12 Dec 2026, 14:12 Zurich time". */
export function zoneDateTime(date: Date, zone: string): string {
	return `${formatIn(zone, dayOptions, date)}, ${zoneTime(date, zone)}`;
}

function pad(value: number): string {
	return String(value).padStart(TWO_DIGITS, "0");
}

/** "2026-12-12T14:12:00+01:00": the wall clock in the site's zone with its offset. */
export function zoneIso(date: Date, zone: string): string {
	const parts = new Map(
		new Intl.DateTimeFormat("en-GB", { timeZone: zone, ...partsOptions })
			.formatToParts(date)
			.map((part) => [part.type, part.value])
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
	const offsetMinutes = Math.round((wallAsUtc - wholeSecondMs) / MS_PER_MINUTE);
	const sign = offsetMinutes < 0 ? "-" : "+";
	const absolute = Math.abs(offsetMinutes);
	const offset = `${sign}${pad(Math.floor(absolute / MINUTES_PER_HOUR))}:${pad(absolute % MINUTES_PER_HOUR)}`;
	return `${field("year")}-${pad(field("month"))}-${pad(field("day"))}T${pad(field("hour"))}:${pad(field("minute"))}:${pad(field("second"))}${offset}`;
}
