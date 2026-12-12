// App build ids: which build a client runs, and whether it is older than a
// cutoff. Shared by the backend counts, the legacy registry, the app and the
// build that names itself (vite.config.ts). Imports nothing, so the build
// config can load it.

const BUILD_ID_PATTERN =
	/^(?<date>\d{4}-\d{2}-\d{2})T(?<time>\d{2}:\d{2})Z\.(?<sha>[0-9a-f]{7,12})$/;
export const CUTOFF_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/;
export const NO_BUILD = "none";
export const DEV_BUILD = "dev";
export const UNTRACKED_ONLY = "0000-01-01T00:00Z";

const TIME_LENGTH = "2026-12-12T10:31Z".length;
const MINUTE_LENGTH = "2026-12-12T10:31".length;
const MS_PER_SECOND = 1000;

/** The build a client reported, or `none` when it sent nothing usable. */
export function buildOrNone(value: string | undefined): string {
	if (value === DEV_BUILD) return DEV_BUILD;
	return value !== undefined && BUILD_ID_PATTERN.test(value)
		? value
		: NO_BUILD;
}

/** Whether `build` was made before `cutoff`. An untracked build is older
 *  than every cutoff; a dev build is never older. */
export function isOlder(build: string, cutoff: string): boolean {
	if (build === NO_BUILD) return true;
	if (build === DEV_BUILD) return false;
	return build.slice(0, TIME_LENGTH) < cutoff;
}

export function laterCutoff(first: string, second: string): string {
	return first > second ? first : second;
}

/** The build id a deploy gets: the commit's time to the minute in UTC, then
 *  `.` and the short sha. */
export function buildIdOf(commitSeconds: number, sha: string): string {
	const minute = new Date(commitSeconds * MS_PER_SECOND)
		.toISOString()
		.slice(0, MINUTE_LENGTH);
	return `${minute}Z.${sha}`;
}

/** The parts of a build id, or undefined for `none`, `dev` and anything
 *  malformed. */
export function buildParts(
	build: string
): { date: string; time: string; sha: string } | undefined {
	const parts = BUILD_ID_PATTERN.exec(build)?.groups;
	if (!parts) return undefined;
	return { date: parts.date, time: parts.time, sha: parts.sha };
}

export const BUILD_WINDOW_DAYS = 7;
export const MAX_BUILDS_PER_DAY = 200;
/** Distinct builds one viewer may count per day. A viewer who sends more
 *  (a fake or a loop) counts only the first this many, so no day's read is
 *  filled with one viewer's ids. */
export const MAX_BUILDS_PER_VIEWER_DAY = 5;

/** One day's viewers of one build, as stored in `buildDaily`. */
export type BuildRow = { day: string; build: string; viewers: number };

/** A build seen in the window, with its viewer-days summed over the days. */
export type ActiveBuild = { build: string; viewerDays: number };
