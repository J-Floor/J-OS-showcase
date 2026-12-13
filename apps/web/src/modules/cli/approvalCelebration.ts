import { type Accessor, createEffect, on } from "solid-js";

import { celebrate } from "../../lib/celebrate.ts";

import type { Decision } from "./decision.ts";

/** Celebrates once, when the server answers a decision with approved. A press
 *  on its own, a denial or a failed send celebrates nothing. */
export function celebrateOnApproval<State extends string>(
	decision: Accessor<Decision<State>>
): void {
	createEffect(
		on(
			decision,
			(current) => {
				if (current.kind === "answered" && current.state === "approved")
					celebrate();
			},
			{ defer: true }
		)
	);
}
