import type { Look } from "./look.ts";

/** The look on show: each slot is the event's, else the weather's. A look
 *  leaves out the slots it does not fill. */
export function resolveLook(
	weather: Look | undefined,
	event: Look | undefined
): Look {
	return { ...weather, ...event };
}
