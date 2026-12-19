// apps/web/convex/lib/lifecycleDiagram.ts
//
// Pure: no filesystem, no Convex. `scripts/lifecycleDiagram.ts` is the only
// thing that writes the result to disk.
import { toMermaid as renderMermaid, type Edge } from "@j-os/machine/diagram";

import { ALL_STATES, TABLE } from "./lifecycle.ts";

/** Render TABLE as a Mermaid state diagram. The table is the source of truth. */
export function toMermaid(): string {
	const edges: Edge[] = Object.entries(TABLE).flatMap(([from, node]) =>
		Object.entries(node).map(([event, rule]) => ({
			from,
			to: typeof rule.to === "string" ? rule.to : "dynamic",
			event,
		}))
	);
	return renderMermaid(ALL_STATES, edges);
}
