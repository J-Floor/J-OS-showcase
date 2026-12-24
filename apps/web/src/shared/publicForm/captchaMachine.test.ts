import { expect, test } from "vitest";

import {
	captchaTransition,
	initialCaptcha,
	type CaptchaEvent,
	type CaptchaState,
} from "./captchaMachine.ts";

const states = {
	idle: initialCaptcha,
	loading: { kind: "loading" },
	solving: { kind: "solving" },
	ready: { kind: "ready", token: "token-1", solvedAt: 1 },
	failed: { kind: "failed" },
} satisfies Record<string, CaptchaState>;

const events = {
	started: { type: "started" },
	loaded: { type: "loaded" },
	solved: { type: "solved", token: "token-2", at: 2 },
	expired: { type: "expired" },
	failed: { type: "failed" },
	taken: { type: "taken" },
} satisfies Record<string, CaptchaEvent>;

type StateName = keyof typeof states;
type EventName = keyof typeof events;

// Every state name and every event name needs a row, so a new one is a
// compile error until its result is written here. Each pair that the
// machine does not act on keeps the state it had.
const expected: Record<StateName, Record<EventName, CaptchaState>> = {
	idle: {
		started: states.loading,
		loaded: states.idle,
		solved: states.idle,
		expired: states.idle,
		failed: states.idle,
		taken: states.idle,
	},
	loading: {
		started: states.loading,
		loaded: states.solving,
		solved: states.loading,
		expired: states.loading,
		failed: states.failed,
		taken: states.loading,
	},
	solving: {
		started: states.solving,
		loaded: states.solving,
		solved: { kind: "ready", token: "token-2", solvedAt: 2 },
		expired: states.solving,
		failed: states.failed,
		taken: states.solving,
	},
	ready: {
		started: states.ready,
		loaded: states.ready,
		solved: { kind: "ready", token: "token-2", solvedAt: 2 },
		expired: states.solving,
		failed: states.ready,
		taken: states.solving,
	},
	failed: {
		started: states.loading,
		loaded: states.failed,
		solved: { kind: "ready", token: "token-2", solvedAt: 2 },
		expired: states.failed,
		failed: states.failed,
		taken: states.failed,
	},
};

const rows = (Object.keys(expected) as StateName[]).flatMap((state) =>
	(Object.keys(expected[state]) as EventName[]).map(
		(event) => [state, event, expected[state][event]] as const
	)
);

test.each(rows)("%s, on %s", (state, event, want) => {
	expect(captchaTransition(states[state], events[event])).toEqual(want);
});

test("a state the machine acts on for a pair keeps the same object when ignored", () => {
	const ready = states.ready;
	expect(captchaTransition(ready, events.started)).toBe(ready);
});
