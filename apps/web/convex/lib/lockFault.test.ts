import { describe, expect, it, test } from "vitest";

import {
	BATTERY_CLEAR_MS,
	batteryCleared,
	HEALTHY,
	storedLockCondition,
	transition,
	type LockFaultEvent,
	type LockFaultPhase,
	type LockFaultState,
} from "./lockFault.ts";

const T0 = 1_800_000_000_000;
const MINUTE = 60_000;

type Read = Extract<LockFaultEvent, { type: "READ" }>;

function read(change: Partial<Read> = {}): Read {
	return {
		type: "READ",
		online: true,
		battery: { low: false },
		responding: true,
		at: T0,
		...change,
	};
}

const LOW = { battery: { low: true } };
const READINGS = {
	fine: read(),
	"no battery": read({ battery: undefined }),
	low: read(LOW),
	offline: read({ online: false }),
	"offline, was low": read({ ...LOW, online: false }),
	"not responding": read({ responding: false }),
	"not responding, low": read({ ...LOW, responding: false }),
	"read failed": { type: "READ_FAILED", responding: true },
	"read failed, not responding": { type: "READ_FAILED", responding: false },
} satisfies Record<string, LockFaultEvent>;

type Reading = keyof typeof READINGS;

const NEXT: Record<LockFaultPhase, Record<Reading, LockFaultPhase>> = {
	healthy: {
		"no battery": "healthy",
		fine: "healthy",
		low: "batteryLow",
		offline: "offline",
		"offline, was low": "batteryDead",
		"not responding": "unresponsive",
		"not responding, low": "batteryDead",
		"read failed": "healthy",
		"read failed, not responding": "unresponsive",
	},
	batteryLow: {
		"no battery": "batteryLow",
		fine: "batteryLow",
		low: "batteryLow",
		offline: "batteryDead",
		"offline, was low": "batteryDead",
		"not responding": "batteryDead",
		"not responding, low": "batteryDead",
		"read failed": "batteryLow",
		"read failed, not responding": "batteryDead",
	},
	batteryDead: {
		"no battery": "batteryDead",
		fine: "batteryDead",
		low: "batteryDead",
		offline: "batteryDead",
		"offline, was low": "batteryDead",
		"not responding": "batteryDead",
		"not responding, low": "batteryDead",
		"read failed": "batteryDead",
		"read failed, not responding": "batteryDead",
	},
	offline: {
		"no battery": "healthy",
		fine: "healthy",
		low: "batteryLow",
		offline: "offline",
		"offline, was low": "batteryDead",
		"not responding": "unresponsive",
		"not responding, low": "batteryDead",
		"read failed": "offline",
		"read failed, not responding": "offline",
	},
	unresponsive: {
		"no battery": "healthy",
		fine: "healthy",
		low: "batteryLow",
		offline: "offline",
		"offline, was low": "batteryDead",
		"not responding": "unresponsive",
		"not responding, low": "batteryDead",
		"read failed": "healthy",
		"read failed, not responding": "unresponsive",
	},
};

describe("transition", () => {
	const cases = (Object.keys(NEXT) as LockFaultPhase[]).flatMap((from) =>
		(Object.keys(READINGS) as Reading[]).map((reading) => ({
			from,
			reading,
			to: NEXT[from][reading],
		}))
	);
	test.each(cases)("$from, $reading: $to", ({ from, reading, to }) => {
		expect(transition({ phase: from }, READINGS[reading]).phase).toBe(to);
	});
});

function run(events: LockFaultEvent[]): LockFaultPhase[] {
	let state: LockFaultState = HEALTHY;
	return events.map((event) => {
		state = transition(state, event);
		return state.phase;
	});
}

describe("sequences", () => {
	it("a changed battery clears after an hour of normal readings", () => {
		expect(
			run([
				read(LOW),
				read({ ...LOW, online: false, at: T0 + 10 * MINUTE }),
				read({ at: T0 + 20 * MINUTE }),
				read({ at: T0 + 20 * MINUTE + BATTERY_CLEAR_MS - 1 }),
				read({ at: T0 + 20 * MINUTE + BATTERY_CLEAR_MS }),
			])
		).toEqual([
			"batteryLow",
			"batteryDead",
			"batteryDead",
			"batteryDead",
			"healthy",
		]);
	});

	it.each([
		{ name: "low", reading: LOW },
		{ name: "offline", reading: { online: false } },
		{ name: "missing", reading: { battery: undefined } },
	])("a $name reading restarts the hour", ({ reading }) => {
		const phases = run([
			read(LOW),
			read({ at: T0 + MINUTE }),
			read({ ...reading, at: T0 + 50 * MINUTE }),
			read({ at: T0 + 55 * MINUTE }),
			read({ at: T0 + 65 * MINUTE }),
		]);
		expect(phases).not.toContain("healthy");
	});

	it("a changed battery clears even while the old failed attempts are the newest", () => {
		expect(
			run([
				read({ ...LOW, responding: false }),
				read({ responding: false, at: T0 + MINUTE }),
				read({
					responding: false,
					at: T0 + MINUTE + BATTERY_CLEAR_MS,
				}),
			])
		).toEqual(["batteryDead", "batteryDead", "healthy"]);
	});

	it.each([
		{ responding: false, middle: "batteryDead" },
		{ responding: true, middle: "batteryLow" },
	])(
		"a failed read keeps the hour running (responding: $responding)",
		({ responding, middle }) => {
			expect(
				run([
					read(LOW),
					read({ at: T0 + MINUTE }),
					{ type: "READ_FAILED", responding },
					read({ at: T0 + MINUTE + BATTERY_CLEAR_MS }),
				])
			).toEqual(["batteryLow", "batteryLow", middle, "healthy"]);
		}
	);

	it("being online again does not clear a lock that stopped responding", () => {
		expect(
			run([
				read({ responding: false }),
				read({ responding: false, online: false }),
				read({ responding: false }),
			])
		).toEqual(["unresponsive", "offline", "unresponsive"]);
	});
});

describe("batteryCleared", () => {
	it.each([
		{ before: "batteryLow", after: "healthy", cleared: true },
		{ before: "batteryDead", after: "healthy", cleared: true },
		{ before: "batteryLow", after: "batteryDead", cleared: false },
		{ before: "offline", after: "healthy", cleared: false },
		{ before: "healthy", after: "healthy", cleared: false },
	] as const)("$before to $after: $cleared", ({ before, after, cleared }) => {
		expect(batteryCleared({ phase: before }, { phase: after })).toBe(
			cleared
		);
	});
});

describe("storedLockCondition", () => {
	// The stored row's two facts decide: the phase is not read.
	it.each([
		// online, responding, condition
		[false, true, "offline"],
		[false, false, "offline"],
		[true, true, "working"],
		[true, false, "notResponding"],
		[undefined, true, "working"],
		[undefined, false, "notResponding"],
	] as const)(
		"online %j, responding %s, is %s",
		(online, responding, condition) => {
			expect(storedLockCondition({ online, responding })).toBe(condition);
		}
	);

	it("is offline for a row the provider reported offline, whatever its phase", () => {
		const row = {
			online: false,
			responding: false,
			fault: { phase: "batteryDead" as const },
		};
		expect(storedLockCondition(row)).toBe("offline");
	});

	it("is working when no row is stored yet", () => {
		expect(storedLockCondition(undefined)).toBe("working");
	});
});
