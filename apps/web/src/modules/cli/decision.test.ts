import { describe, expect, test } from "vitest";

import {
	decisionTransition,
	type Decision,
	type DecisionEvent,
} from "./decision.ts";

type State = "used" | "denied";

const open: Decision<State> = { kind: "open" };
const sending: Decision<State> = { kind: "sending", choice: "approve" };
const failed: Decision<State> = { kind: "failed", message: "no" };
const answered: Decision<State> = { kind: "answered", state: "used" };

const pressed: DecisionEvent<State> = { type: "pressed", choice: "deny" };
const answer: DecisionEvent<State> = { type: "answered", state: "denied" };
const failure: DecisionEvent<State> = { type: "failed", message: "net" };

describe("decisionTransition covers every state and event", () => {
	// `same` rows are refused or ignored: the state comes back by identity.
	test.each<
		[
			string,
			Decision<State>,
			DecisionEvent<State>,
			Decision<State>,
			boolean,
		]
	>([
		[
			"open, pressed: starts sending",
			open,
			pressed,
			{ kind: "sending", choice: "deny" },
			false,
		],
		["open, answered: ignored", open, answer, open, true],
		["open, failed: ignored", open, failure, open, true],
		["sending, pressed: refused", sending, pressed, sending, true],
		[
			"sending, answered: takes the server's answer",
			sending,
			answer,
			{ kind: "answered", state: "denied" },
			false,
		],
		[
			"sending, failed: records the message",
			sending,
			failure,
			{ kind: "failed", message: "net" },
			false,
		],
		[
			"failed, pressed: retries",
			failed,
			pressed,
			{ kind: "sending", choice: "deny" },
			false,
		],
		["failed, answered: ignored", failed, answer, failed, true],
		["failed, failed: ignored", failed, failure, failed, true],
		["answered, pressed: refused", answered, pressed, answered, true],
		["answered, answered: ignored", answered, answer, answered, true],
		["answered, failed: ignored", answered, failure, answered, true],
	])("%s", (_name, state, event, expected, same) => {
		const next = decisionTransition(state, event);
		if (same) expect(next).toBe(state);
		else expect(next).toEqual(expected);
	});
});
