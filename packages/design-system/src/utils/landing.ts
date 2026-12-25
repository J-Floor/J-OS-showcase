/** The attribute that marks an edge where things may come to rest. */
export const LANDING = "data-landing";

/** The kinds of surface that carry the mark. */
type LandingKind = "card" | "control" | "header" | "search" | "table";

/** A mark on an edge that decoration may rest on: it says nothing about what
 *  decorates it. Spread it after the caller's props, so they cannot drop it. */
export function landingSurface(kind: LandingKind): { "data-landing": string } {
	return { [LANDING]: kind };
}
