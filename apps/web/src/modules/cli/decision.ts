import { machine } from "@j-os/machine";
import { createSignal } from "solid-js";

import { call } from "../../lib/call.ts";

import { DECIDE_FAILED } from "./cliCopy.ts";

/** A board member's one decision on a CLI request: approve or deny. */
export type Choice = "approve" | "deny";

/** A board member's one decision on a CLI request: nothing yet, sending, failed,
 *  or answered by the server. `answered` carries the server's state after the
 *  decision, or null when the server did not treat the caller as the owner.
 *  The end screen comes from that answer, never from the button pressed. A
 *  press is ignored while one is already in flight. */
export type Decision<State, Pressed = Choice> =
	| { kind: "open" }
	| { kind: "sending"; choice: Pressed }
	| { kind: "failed"; message: string }
	| { kind: "answered"; state: State | null };

export type DecisionEvent<State, Pressed = Choice> =
	| { type: "pressed"; choice: Pressed }
	| { type: "answered"; state: State | null }
	| { type: "failed"; message: string };

/** The decision machine for one state and press type. Built per call: it is
 *  a few closures, and the state type varies by page. */
function decisionMachine<State, Pressed = Choice>() {
	return machine<Decision<State, Pressed>, DecisionEvent<State, Pressed>>({
		name: "decision",
	})
		.groups({ ready: ["open", "failed"] })
		.on({
			ready: {
				pressed: sendingFrom<State, Pressed>,
				answered: "ignore",
				failed: "ignore",
			},
			sending: {
				pressed: "ignore",
				answered: answeredFrom<State, Pressed>,
				failed: failedFrom<State, Pressed>,
			},
			answered: "ignore",
		});
}

function sendingFrom<State, Pressed>(
	_state: Decision<State, Pressed>,
	event: { choice: Pressed }
): Decision<State, Pressed> {
	return { kind: "sending", choice: event.choice };
}

function answeredFrom<State, Pressed>(
	_state: Decision<State, Pressed>,
	event: { state: State | null }
): Decision<State, Pressed> {
	return { kind: "answered", state: event.state };
}

function failedFrom<State, Pressed>(
	_state: Decision<State, Pressed>,
	event: { message: string }
): Decision<State, Pressed> {
	return { kind: "failed", message: event.message };
}

/** The decision's next state. An event that does not apply returns the state
 *  unchanged, so the caller can tell a refused press by identity. */
export function decisionTransition<State, Pressed = Choice>(
	state: Decision<State, Pressed>,
	event: DecisionEvent<State, Pressed>
): Decision<State, Pressed> {
	return decisionMachine<State, Pressed>().transition(state, event);
}

/** One decision page's state and press handler. `send` makes the server call
 *  for a choice and resolves to the server's state, or null when the server
 *  did not treat the caller as the owner. A failed call shows DECIDE_FAILED. */
export function useDecision<State>(
	send: (choice: Choice) => Promise<State | null>
): {
	decision: () => Decision<State>;
	press: (choice: Choice) => Promise<void>;
} {
	const [decision, setDecision] = createSignal<Decision<State>>({
		kind: "open",
	});

	function apply(event: DecisionEvent<State>) {
		setDecision((current) => decisionTransition(current, event));
	}

	async function press(choice: Choice) {
		const current = decision();
		const next = decisionTransition(current, { type: "pressed", choice });
		if (next === current) return;
		apply({ type: "pressed", choice });
		const result = await call(send(choice), DECIDE_FAILED);
		result.match(
			(state) => {
				apply({ type: "answered", state });
			},
			(failure) => {
				apply({ type: "failed", message: failure.message });
			}
		);
	}

	return { decision, press };
}
