import { expect, it } from "vitest";

import { ALL_STATES, reduce } from "./lifecycle.ts";
import type { Facts, LifecycleEvent, StateId } from "./lifecycleTypes.ts";

/** Every guard passes, so only the machine itself can refuse. */
const FACTS: Facts = {
	verified: true,
	complianceMet: true,
	selfStepsComplete: true,
	everActive: true,
	windowOpen: false,
};

function refusal(from: string, event: object) {
	const result = reduce(from as StateId, event as LifecycleEvent, FACTS);
	return result.isErr() ? result.error.type : "allowed";
}

// The machine refuses an event or a state it does not know.
it.each([
	{ name: "a missing type", event: {} },
	{ name: "an unknown type", event: { type: "NOPE" } },
	{ name: "a name every object has", event: { type: "toString" } },
])("refuses an event with $name in every state", ({ event }) => {
	for (const state of ALL_STATES)
		expect(refusal(state, event)).toBe("IllegalTransition");
});

it("refuses a state it does not know", () => {
	for (const state of ["guest.denied", "nope", "toString"])
		expect(refusal(state, { type: "KICK_OUT" })).toBe("IllegalTransition");
});
