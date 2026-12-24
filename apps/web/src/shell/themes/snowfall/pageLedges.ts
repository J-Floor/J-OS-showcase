import { BRAND_FRAME } from "../../Sidebar/brandLanding.ts";

import type { LedgeRule } from "./ledges.ts";

/** Where snow lands in the app's page, and how high it may pile there. */
export const PAGE_LEDGES: readonly LedgeRule[] = [
	{ selector: '[data-scope="card"][data-part="root"]', cap: 22 },
	{ selector: 'button[data-variant="primary"]', cap: 10 },
	{ selector: `[${BRAND_FRAME}]`, cap: 9 },
	{ selector: "div:has(> table)", cap: 14 },
];

/** How high the snow may pile at the bottom of the window. */
export const GROUND_CAP = 20;
