import type { LogFilter } from "../../../convex/lib/activity/read.ts";
import { shiftDay } from "../../../convex/lib/appViews.ts";
import {
	composeZoned,
	SITE_TIMEZONE,
	zonedLocalFromEpoch,
	ISO_DATE_LENGTH,
} from "../../../convex/lib/time.ts";
import type { LogUrlFilter } from "../../shared/log/logLinks.ts";
import type { LogSource } from "../../shared/log/LogView.tsx";

/** The chip that shows every module: no `module` in the URL. */
export const ALL_MODULES = "all";

/** Epoch of local midnight, in the site's timezone, on an ISO date. */
function startOfDay(iso: string): number {
	return composeZoned(iso, "00:00", SITE_TIMEZONE).utc;
}

/** The ISO date (in the site's timezone) a stored epoch falls on. */
export function dayOf(ms: number): string {
	return zonedLocalFromEpoch(ms, SITE_TIMEZONE).slice(0, ISO_DATE_LENGTH);
}

/** The `from` a picked first day stores: its midnight. */
export function fromOfDay(iso: string): number {
	return startOfDay(iso);
}

/** The `to` a picked last day stores. The server's range is exclusive, so
 *  this is the midnight after the day, and the day itself is included. */
export function toOfDay(iso: string): number {
	return startOfDay(shiftDay(iso, 1));
}

/** The last day a stored `to` covers: the day before its midnight. */
export function lastDayOf(to: number): string {
	return dayOf(to - 1);
}

/** The server filter a URL holds: the fields the log reads, nothing else. */
export function logFilterOf(url: LogUrlFilter): LogFilter {
	const filter: LogFilter = {};
	if (url.module !== undefined) filter.module = url.module;
	if (url.entity !== undefined) filter.entity = url.entity;
	if (url.actor !== undefined) filter.actor = url.actor;
	if (url.person !== undefined) filter.person = url.person;
	if (url.from !== undefined) filter.from = url.from;
	if (url.to !== undefined) filter.to = url.to;
	return filter;
}

/** What LogView shows for a URL: the search when `q` is set, else the log. */
export function logSourceOf(url: LogUrlFilter): LogSource {
	const filter = logFilterOf(url);
	return url.q === undefined ? { filter } : { filter, q: url.q };
}

/** True when both ends are set and `to` is not after `from`: no day is in the
 *  range, so the page says so instead of showing an empty log. A search ignores
 *  the dates, so it is never empty for them. */
export function isEmptyRange(url: LogUrlFilter): boolean {
	return (
		url.q === undefined &&
		url.from !== undefined &&
		url.to !== undefined &&
		url.to <= url.from
	);
}
