import { LANDING } from "@j-os/design-system";

import { BRAND_FRAME } from "../../../Sidebar/brandLanding.ts";
import type { Surface } from "../look.ts";

import { GROUND_ID, type Ledge } from "./landing.ts";
import type { LedgeRule } from "./ledges.ts";
import { createPile, resizePile, type Pile } from "./pile.ts";

/** Where things land in the app's page, and how high each may pile there. */
export const SURFACES: readonly LedgeRule[] = [
	{ selector: `[${LANDING}="card"]`, cap: 22, isCard: true },
	{ selector: `[${LANDING}="control"]`, cap: 10 },
	{ selector: `[${LANDING}="header"]`, cap: 12, isUnderBorder: true },
	{ selector: `[${LANDING}="table"]`, cap: 14 },
	{ selector: `[${BRAND_FRAME}]`, cap: 9 },
	{ selector: `[${LANDING}="search"]`, cap: 8 },
];

/** How high the snow may pile at the bottom of the window. */
export const GROUND_CAP = 20;

/** The bottom of the window as a surface. It keeps its snow. */
export function keepGround(cap: number) {
	let ground: { pile: Pile; width: number } | undefined;
	return (width: number, height: number): Ledge => {
		if (!ground)
			ground = {
				pile: createPile(width, cap, { slides: false }),
				width,
			};
		else if (ground.width !== width)
			ground = { pile: resizePile(ground.pile, width), width };
		return {
			id: GROUND_ID,
			x: 0,
			y: height,
			width,
			clipTop: 0,
			clipBottom: height,
			pile: ground.pile,
		};
	};
}

export function surfaceOf(ledge: Ledge): Surface {
	return {
		id: ledge.id,
		x: ledge.x,
		y: ledge.y,
		width: ledge.width,
		clipTop: ledge.clipTop,
		clipBottom: ledge.clipBottom,
		isCard: ledge.isCard ?? false,
	};
}
