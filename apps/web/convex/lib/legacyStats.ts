import type { BuildRow } from "./builds.ts";

export const LEGACY_STATS_PATH = "/legacy/builds";

/** The body `GET /legacy/builds` answers with: `rows` cover the days before
 *  `today` that `BUILD_WINDOW_DAYS` names. `firstDay` is the earliest day
 *  ever counted, or null before any count. */
export type LegacyStats = {
	today: string;
	firstDay: string | null;
	rows: BuildRow[];
};
