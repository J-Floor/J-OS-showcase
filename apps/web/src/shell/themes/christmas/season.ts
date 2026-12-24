import type { SeasonalTheme } from "@j-os/design-system";

import { ICONS } from "../../../shared/icons.ts";

export const CHRISTMAS_NAME = "christmas";

const DECEMBER = 11;
const JANUARY = 0;
const LAST_JANUARY_DAY = 6;

/** The Christmas theme for `now`, local time: 1 December to 6 January, both
 *  included. Undefined outside the season. */
export function christmasOn(now: Date): SeasonalTheme | undefined {
	const month = now.getMonth();
	const isDecember = month === DECEMBER;
	const isEarlyJanuary =
		month === JANUARY && now.getDate() <= LAST_JANUARY_DAY;
	if (!isDecember && !isEarlyJanuary) return undefined;
	const decemberYear = isDecember ? now.getFullYear() : now.getFullYear() - 1;
	return {
		name: CHRISTMAS_NAME,
		label: "Christmas",
		icon: ICONS.seasonalTheme,
		edition: `${CHRISTMAS_NAME}-${decemberYear}`,
	};
}
