import { err, ok, type Result } from "neverthrow";

import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

import { canHaveHost, canHost } from "./derive.ts";
import type { PeopleError } from "./errors/people.ts";
import type { LifecycleEvent } from "./lifecycleTypes.ts";
import { checkPersonReference } from "./peopleRefs.ts";

function isPast(until: number | undefined, now: number): boolean {
	return until !== undefined && until <= now;
}

/**
 * The checks a board member's lifecycle event must pass before it is applied
 * over the wire: a guest window ends in the future, and a named host may host
 * (`canHost`). Internal callers (seed, import, scheduled jobs) apply events
 * without it.
 */
export async function checkBoardEvent(
	context: QueryCtx,
	event: LifecycleEvent,
	now: number
): Promise<Result<void, PeopleError>> {
	// oxlint-disable-next-line jos/no-hand-rolled-machine -- a pre-check on the event before it reaches the machine; it decides no next state
	if (event.type === "EXTEND_WINDOW")
		return isPast(event.until, now) ? err({ type: "ExpiryInPast" }) : ok();
	// oxlint-disable-next-line jos/no-hand-rolled-machine -- a pre-check on the event before it reaches the machine; it decides no next state
	if (event.type !== "APPROVE_GUEST") return ok();
	if (isPast(event.until, now)) return err({ type: "ExpiryInPast" });
	if (event.hostedById === undefined) return ok();
	const host = await checkPersonReference<PeopleError>(
		context,
		event.hostedById,
		{ now, isEligible: canHost },
		{ type: "HostNotEligible" }
	);
	return host.isErr() ? err(host.error) : ok();
}

/** Only a guest has a host (`canHaveHost`). */
export function checkHostTarget(
	person: Doc<"people">
): Result<void, PeopleError> {
	return canHaveHost(person) ? ok() : err({ type: "NotAGuest" });
}
