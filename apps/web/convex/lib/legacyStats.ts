import type { BuildRow } from "./builds.ts";
import { bearerMatches } from "./secret.ts";

export const LEGACY_STATS_PATH = "/legacy/builds";

export type StatsAccess = "ok" | "unauthorized" | "not found";

/** Who may read the stats: a caller with the configured token. With no
 *  token configured the route does not exist. */
export async function statsAccess(
	authorization: string | null,
	token: string | undefined
): Promise<StatsAccess> {
	if (!token) return "not found";
	return (await bearerMatches(authorization, token)) ? "ok" : "unauthorized";
}

/** The body `GET /legacy/builds` answers with: `rows` cover the days before
 *  `today` that `BUILD_WINDOW_DAYS` names. `firstDay` is the earliest day
 *  ever counted, or null before any count. */
export type LegacyStats = {
	today: string;
	firstDay: string | null;
	rows: BuildRow[];
};
