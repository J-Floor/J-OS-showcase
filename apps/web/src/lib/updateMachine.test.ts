import { expect, it } from "vitest";

import {
	transitionUpdate,
	type UpdateState,
	type UpdateEvent,
} from "./updateMachine.ts";

const partial = { done: 1, total: 2 };
const full = { done: 2, total: 2 };
const idle = { kind: "idle" } as const;
const updating = { kind: "updating", progress: partial } as const;
const growing = { kind: "growing", progress: full } as const;
const activated = { kind: "activated", progress: full } as const;
const complete = {
	kind: "complete",
	progress: full,
	elapsed: 0,
	since: null,
} as const;
const pending = { ...complete, kind: "pending" } as const;
const reloading = { kind: "reloading", progress: full } as const;
const events: UpdateEvent[] = [
	{ type: "start" },
	{ type: "progress", progress: partial },
	{ type: "progress", progress: full },
	{ type: "activate", now: 200 },
	{ type: "timeout" },
	{ type: "frame", now: 0 },
	{ type: "tabHidden", now: 199 },
	{ type: "expiry", now: 200 },
	{ type: "logoComplete" },
];
const table: [UpdateState, UpdateState[]][] = [
	[
		idle,
		[
			{ kind: "updating", progress: undefined },
			updating,
			growing,
			{ ...activated, progress: { done: 1, total: 1 } },
			idle,
			idle,
			idle,
			idle,
			idle,
		],
	],
	[
		updating,
		[
			updating,
			updating,
			growing,
			activated,
			idle,
			updating,
			updating,
			updating,
			updating,
		],
	],
	[
		growing,
		[
			growing,
			growing,
			growing,
			activated,
			idle,
			growing,
			growing,
			growing,
			complete,
		],
	],
	[
		activated,
		[
			activated,
			activated,
			activated,
			activated,
			activated,
			activated,
			activated,
			activated,
			pending,
		],
	],
	[
		complete,
		[
			complete,
			complete,
			complete,
			pending,
			idle,
			{ ...complete, since: 0 },
			complete,
			complete,
			complete,
		],
	],
	[
		pending,
		[
			pending,
			pending,
			pending,
			pending,
			pending,
			{ ...pending, since: 0 },
			pending,
			pending,
			pending,
		],
	],
	[reloading, events.map(() => reloading)],
];
for (const [state, expected] of table) {
	it.each(events.map((event, index) => ({ event, result: expected[index] })))(
		state.kind + " handles $event",
		({ event, result }) => {
			expect(transitionUpdate(state, event)).toEqual(result);
		}
	);
}
it.each([199, 200, 4000])("credits at most 200 of %i visible ms", (now) => {
	const visible = { ...complete, since: 0 };
	const paused = transitionUpdate(visible, { type: "tabHidden", now });
	expect(paused).toEqual({ ...complete, elapsed: Math.min(now, 200) });
	expect(transitionUpdate(visible, { type: "activate", now }).kind).toBe(
		now < 200 ? "pending" : "reloading"
	);
	expect(
		transitionUpdate({ ...pending, since: 0 }, { type: "expiry", now }).kind
	).toBe(now < 200 ? "pending" : "reloading");
});
