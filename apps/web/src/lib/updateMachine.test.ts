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
	{ type: "activate", now: 800 },
	{ type: "timeout" },
	{ type: "frame", now: 0 },
	{ type: "tabHidden", now: 799 },
	{ type: "expiry", now: 800 },
];
const table: [UpdateState, UpdateState[]][] = [
	[
		idle,
		[
			{ kind: "updating", progress: undefined },
			updating,
			complete,
			{ ...pending, progress: { done: 1, total: 1 } },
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
			complete,
			pending,
			idle,
			updating,
			updating,
			updating,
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
it.each([799, 800, 4000])("credits at most 800 of %i visible ms", (now) => {
	const visible = { ...complete, since: 0 };
	const paused = transitionUpdate(visible, { type: "tabHidden", now });
	expect(paused).toEqual({ ...complete, elapsed: Math.min(now, 800) });
	expect(transitionUpdate(visible, { type: "activate", now }).kind).toBe(
		now < 800 ? "pending" : "reloading"
	);
	expect(
		transitionUpdate({ ...pending, since: 0 }, { type: "expiry", now }).kind
	).toBe(now < 800 ? "pending" : "reloading");
});
