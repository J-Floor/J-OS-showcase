import { describe, expect, it } from "vitest";

import {
	fromReading,
	initialState,
	isHeld,
	opposite,
	transition,
	type DoorTraits,
	type SlotEvent,
	type SlotState,
} from "./doorSlotMachine.ts";

const LOCKABLE: DoorTraits = { canLock: true, momentary: false };
const BUZZER: DoorTraits = { canLock: false, momentary: true };
const PLAIN: DoorTraits = { canLock: false, momentary: false };

const DURATION_MS = 1500;
const REMAINING_MS = 1000;
const TICK_MS = 400;

const PENDING: SlotState = { kind: "pending" };
const IDLE_UNLOCK: SlotState = { kind: "idle", offer: "unlock" };
const IDLE_LOCK: SlotState = { kind: "idle", offer: "lock" };
const IDLE_BOTH: SlotState = { kind: "idle", offer: "both" };
const NOTICE_OFFLINE: SlotState = { kind: "notice", notice: "offline" };
const NOTICE_NO_PROVIDER: SlotState = { kind: "notice", notice: "no-provider" };
const MOVING_UNLOCK: SlotState = { kind: "inMotion", action: "unlock" };
const MOVING_LOCK: SlotState = { kind: "inMotion", action: "lock" };
const SENDING_UNLOCK: SlotState = { kind: "sending", action: "unlock" };
const SENDING_LOCK: SlotState = { kind: "sending", action: "lock" };
const WAKING_UNLOCK: SlotState = { kind: "waking", action: "unlock" };
const WAKING_LOCK: SlotState = { kind: "waking", action: "lock" };
const RUNNING_UNLOCK: SlotState = {
	kind: "running",
	action: "unlock",
	durationMs: DURATION_MS,
};
const RUNNING_LOCK: SlotState = {
	kind: "running",
	action: "lock",
	durationMs: DURATION_MS,
};
const OPEN: SlotState = {
	kind: "open",
	durationMs: DURATION_MS,
	remainingMs: REMAINING_MS,
};
const SETTLING_UNLOCK: SlotState = { kind: "settling", next: "unlock" };
const SETTLING_LOCK: SlotState = { kind: "settling", next: "lock" };
const RESULT_STICKY_UNLOCK: SlotState = {
	kind: "result",
	action: "unlock",
	tone: "error",
	text: "Did not open",
	link: "wifi",
	sticky: true,
	lockOffline: false,
};
const RESULT_PLAIN_UNLOCK: SlotState = {
	kind: "result",
	action: "unlock",
	tone: "neutral",
	text: "Opened",
	link: null,
	sticky: false,
	lockOffline: false,
};
const RESULT_PLAIN_LOCK: SlotState = {
	kind: "result",
	action: "lock",
	tone: "warning",
	text: "Locked late",
	link: null,
	sticky: false,
	lockOffline: false,
};
const RESULT_STICKY_LOCK: SlotState = { ...RESULT_PLAIN_LOCK, sticky: true };

/** One representative per state kind, for rows that hold for every state. */
const EVERY_STATE: [string, SlotState][] = [
	["pending", PENDING],
	["idle unlock", IDLE_UNLOCK],
	["idle both", IDLE_BOTH],
	["notice offline", NOTICE_OFFLINE],
	["moving unlock", MOVING_UNLOCK],
	["sending unlock", SENDING_UNLOCK],
	["waking unlock", WAKING_UNLOCK],
	["running unlock", RUNNING_UNLOCK],
	["open", OPEN],
	["settling unlock", SETTLING_UNLOCK],
	["result sticky", RESULT_STICKY_UNLOCK],
];

type Row = [string, SlotState, SlotEvent, DoorTraits, SlotState];

const readingRows: Row[] = [
	[
		"pending + undefined stays pending",
		PENDING,
		{ type: "reading", reading: undefined },
		LOCKABLE,
		PENDING,
	],
	[
		"pending + locked",
		PENDING,
		{ type: "reading", reading: "locked" },
		LOCKABLE,
		IDLE_UNLOCK,
	],
	[
		"pending + unlocked",
		PENDING,
		{ type: "reading", reading: "unlocked" },
		LOCKABLE,
		IDLE_LOCK,
	],
	[
		"pending + unlocking",
		PENDING,
		{ type: "reading", reading: "unlocking" },
		LOCKABLE,
		MOVING_UNLOCK,
	],
	[
		"pending + locking",
		PENDING,
		{ type: "reading", reading: "locking" },
		LOCKABLE,
		MOVING_LOCK,
	],
	[
		"pending + offline",
		PENDING,
		{ type: "reading", reading: "offline" },
		LOCKABLE,
		NOTICE_OFFLINE,
	],
	[
		"pending + no-provider",
		PENDING,
		{ type: "reading", reading: "no-provider" },
		LOCKABLE,
		NOTICE_NO_PROVIDER,
	],
	[
		"pending + unknown",
		PENDING,
		{ type: "reading", reading: "unknown" },
		LOCKABLE,
		IDLE_BOTH,
	],
	[
		"idle + undefined",
		IDLE_UNLOCK,
		{ type: "reading", reading: undefined },
		LOCKABLE,
		PENDING,
	],
	[
		"idle + locked",
		IDLE_UNLOCK,
		{ type: "reading", reading: "locked" },
		LOCKABLE,
		IDLE_UNLOCK,
	],
	[
		"idle + unlocked",
		IDLE_UNLOCK,
		{ type: "reading", reading: "unlocked" },
		LOCKABLE,
		IDLE_LOCK,
	],
	[
		"idle + unlocking",
		IDLE_UNLOCK,
		{ type: "reading", reading: "unlocking" },
		LOCKABLE,
		MOVING_UNLOCK,
	],
	[
		"idle + locking",
		IDLE_UNLOCK,
		{ type: "reading", reading: "locking" },
		LOCKABLE,
		MOVING_LOCK,
	],
	[
		"idle + offline",
		IDLE_UNLOCK,
		{ type: "reading", reading: "offline" },
		LOCKABLE,
		NOTICE_OFFLINE,
	],
	[
		"idle + no-provider",
		IDLE_UNLOCK,
		{ type: "reading", reading: "no-provider" },
		LOCKABLE,
		NOTICE_NO_PROVIDER,
	],
	[
		"idle + unknown",
		IDLE_UNLOCK,
		{ type: "reading", reading: "unknown" },
		LOCKABLE,
		IDLE_BOTH,
	],
	[
		"notice + undefined",
		NOTICE_OFFLINE,
		{ type: "reading", reading: undefined },
		LOCKABLE,
		PENDING,
	],
	[
		"notice + locked",
		NOTICE_OFFLINE,
		{ type: "reading", reading: "locked" },
		LOCKABLE,
		IDLE_UNLOCK,
	],
	[
		"notice + unlocked",
		NOTICE_OFFLINE,
		{ type: "reading", reading: "unlocked" },
		LOCKABLE,
		IDLE_LOCK,
	],
	[
		"notice + unlocking",
		NOTICE_OFFLINE,
		{ type: "reading", reading: "unlocking" },
		LOCKABLE,
		MOVING_UNLOCK,
	],
	[
		"notice + locking",
		NOTICE_OFFLINE,
		{ type: "reading", reading: "locking" },
		LOCKABLE,
		MOVING_LOCK,
	],
	[
		"notice + offline",
		NOTICE_OFFLINE,
		{ type: "reading", reading: "offline" },
		LOCKABLE,
		NOTICE_OFFLINE,
	],
	[
		"notice + no-provider",
		NOTICE_OFFLINE,
		{ type: "reading", reading: "no-provider" },
		LOCKABLE,
		NOTICE_NO_PROVIDER,
	],
	[
		"notice + unknown",
		NOTICE_OFFLINE,
		{ type: "reading", reading: "unknown" },
		LOCKABLE,
		IDLE_BOTH,
	],
	[
		"moving + undefined",
		MOVING_UNLOCK,
		{ type: "reading", reading: undefined },
		LOCKABLE,
		PENDING,
	],
	[
		"moving + locked",
		MOVING_UNLOCK,
		{ type: "reading", reading: "locked" },
		LOCKABLE,
		IDLE_UNLOCK,
	],
	[
		"moving + unlocked",
		MOVING_UNLOCK,
		{ type: "reading", reading: "unlocked" },
		LOCKABLE,
		IDLE_LOCK,
	],
	[
		"moving + unlocking",
		MOVING_UNLOCK,
		{ type: "reading", reading: "unlocking" },
		LOCKABLE,
		MOVING_UNLOCK,
	],
	[
		"moving + locking",
		MOVING_UNLOCK,
		{ type: "reading", reading: "locking" },
		LOCKABLE,
		MOVING_LOCK,
	],
	[
		"moving + offline",
		MOVING_UNLOCK,
		{ type: "reading", reading: "offline" },
		LOCKABLE,
		NOTICE_OFFLINE,
	],
	[
		"moving + no-provider",
		MOVING_UNLOCK,
		{ type: "reading", reading: "no-provider" },
		LOCKABLE,
		NOTICE_NO_PROVIDER,
	],
	[
		"moving + unknown",
		MOVING_UNLOCK,
		{ type: "reading", reading: "unknown" },
		LOCKABLE,
		IDLE_BOTH,
	],
	[
		"settling + undefined stays",
		SETTLING_UNLOCK,
		{ type: "reading", reading: undefined },
		LOCKABLE,
		SETTLING_UNLOCK,
	],
	[
		"settling + locked",
		SETTLING_UNLOCK,
		{ type: "reading", reading: "locked" },
		LOCKABLE,
		IDLE_UNLOCK,
	],
	[
		"settling + unlocked",
		SETTLING_UNLOCK,
		{ type: "reading", reading: "unlocked" },
		LOCKABLE,
		IDLE_LOCK,
	],
	[
		"settling + unlocking",
		SETTLING_UNLOCK,
		{ type: "reading", reading: "unlocking" },
		LOCKABLE,
		MOVING_UNLOCK,
	],
	[
		"settling + offline",
		SETTLING_UNLOCK,
		{ type: "reading", reading: "offline" },
		LOCKABLE,
		NOTICE_OFFLINE,
	],
	[
		"settling + unknown",
		SETTLING_UNLOCK,
		{ type: "reading", reading: "unknown" },
		LOCKABLE,
		IDLE_BOTH,
	],
	[
		"sending ignores readings",
		SENDING_UNLOCK,
		{ type: "reading", reading: "locked" },
		LOCKABLE,
		SENDING_UNLOCK,
	],
	[
		"waking ignores readings",
		WAKING_UNLOCK,
		{ type: "reading", reading: "locked" },
		LOCKABLE,
		WAKING_UNLOCK,
	],
	[
		"running ignores readings",
		RUNNING_UNLOCK,
		{ type: "reading", reading: "unlocked" },
		LOCKABLE,
		RUNNING_UNLOCK,
	],
	[
		"open ignores readings",
		OPEN,
		{ type: "reading", reading: "locked" },
		LOCKABLE,
		OPEN,
	],
	[
		"result ignores readings",
		RESULT_STICKY_UNLOCK,
		{ type: "reading", reading: "offline" },
		LOCKABLE,
		RESULT_STICKY_UNLOCK,
	],
	[
		"plain door ignores readings",
		PENDING,
		{ type: "reading", reading: "locked" },
		PLAIN,
		PENDING,
	],
	[
		"buzzer ignores readings",
		IDLE_UNLOCK,
		{ type: "reading", reading: "unlocked" },
		BUZZER,
		IDLE_UNLOCK,
	],
];

const pressRows: Row[] = [
	[
		"idle unlock + unlock sends",
		IDLE_UNLOCK,
		{ type: "press", action: "unlock" },
		LOCKABLE,
		SENDING_UNLOCK,
	],
	[
		"idle unlock + lock is ignored",
		IDLE_UNLOCK,
		{ type: "press", action: "lock" },
		LOCKABLE,
		IDLE_UNLOCK,
	],
	[
		"idle lock + lock sends",
		IDLE_LOCK,
		{ type: "press", action: "lock" },
		LOCKABLE,
		SENDING_LOCK,
	],
	[
		"idle lock + unlock is ignored",
		IDLE_LOCK,
		{ type: "press", action: "unlock" },
		LOCKABLE,
		IDLE_LOCK,
	],
	[
		"idle both + unlock sends",
		IDLE_BOTH,
		{ type: "press", action: "unlock" },
		LOCKABLE,
		SENDING_UNLOCK,
	],
	[
		"idle both + lock sends",
		IDLE_BOTH,
		{ type: "press", action: "lock" },
		LOCKABLE,
		SENDING_LOCK,
	],
	[
		"buzzer idle unlock + unlock sends",
		IDLE_UNLOCK,
		{ type: "press", action: "unlock" },
		BUZZER,
		SENDING_UNLOCK,
	],
	...EVERY_STATE.filter(([, state]) => state.kind !== "idle").map(
		([name, state]): Row => [
			`${name} + unlock is ignored`,
			state,
			{ type: "press", action: "unlock" },
			LOCKABLE,
			state,
		]
	),
	...EVERY_STATE.filter(([, state]) => state.kind !== "idle").map(
		([name, state]): Row => [
			`${name} + lock is ignored`,
			state,
			{ type: "press", action: "lock" },
			LOCKABLE,
			state,
		]
	),
];

const acceptedRows: Row[] = [
	[
		"sending unlock becomes waking",
		SENDING_UNLOCK,
		{ type: "accepted" },
		LOCKABLE,
		WAKING_UNLOCK,
	],
	[
		"sending lock becomes waking",
		SENDING_LOCK,
		{ type: "accepted" },
		LOCKABLE,
		WAKING_LOCK,
	],
	...EVERY_STATE.filter(([, state]) => state.kind !== "sending").map(
		([name, state]): Row => [
			`${name} ignores accepted`,
			state,
			{ type: "accepted" },
			LOCKABLE,
			state,
		]
	),
];

const reactedRows: Row[] = [
	[
		"momentary unlock opens with remaining = duration",
		WAKING_UNLOCK,
		{ type: "reacted", durationMs: DURATION_MS },
		BUZZER,
		{ kind: "open", durationMs: DURATION_MS, remainingMs: DURATION_MS },
	],
	[
		"lockable unlock runs",
		WAKING_UNLOCK,
		{ type: "reacted", durationMs: DURATION_MS },
		LOCKABLE,
		RUNNING_UNLOCK,
	],
	[
		"momentary lock runs",
		WAKING_LOCK,
		{ type: "reacted", durationMs: DURATION_MS },
		BUZZER,
		RUNNING_LOCK,
	],
	[
		"lockable lock runs",
		WAKING_LOCK,
		{ type: "reacted", durationMs: DURATION_MS },
		LOCKABLE,
		RUNNING_LOCK,
	],
	...EVERY_STATE.filter(([, state]) => state.kind !== "waking").map(
		([name, state]): Row => [
			`${name} ignores reacted`,
			state,
			{ type: "reacted", durationMs: DURATION_MS },
			BUZZER,
			state,
		]
	),
];

function finishedEvent(isSticky: boolean): SlotEvent {
	return {
		type: "finished",
		tone: "error",
		text: "Did not open",
		link: "wifi",
		sticky: isSticky,
	};
}

const finishedRows: Row[] = [
	[
		"sending unlock finishes to result",
		SENDING_UNLOCK,
		finishedEvent(true),
		LOCKABLE,
		RESULT_STICKY_UNLOCK,
	],
	[
		"a press refused as offline finishes to a result that says so",
		SENDING_UNLOCK,
		{
			type: "finished",
			tone: "warning",
			text: "Lock is disconnected",
			link: null,
			sticky: false,
			lockOffline: true,
		},
		LOCKABLE,
		{
			kind: "result",
			action: "unlock",
			tone: "warning",
			text: "Lock is disconnected",
			link: null,
			sticky: false,
			lockOffline: true,
		},
	],
	[
		"waking lock finishes to result",
		WAKING_LOCK,
		{
			type: "finished",
			tone: "neutral",
			text: "Locked",
			link: null,
			sticky: false,
		},
		LOCKABLE,
		{
			kind: "result",
			action: "lock",
			tone: "neutral",
			text: "Locked",
			link: null,
			sticky: false,
			lockOffline: false,
		},
	],
	[
		"waking unlock finishes to result",
		WAKING_UNLOCK,
		finishedEvent(false),
		BUZZER,
		{
			kind: "result",
			action: "unlock",
			tone: "error",
			text: "Did not open",
			link: "wifi",
			sticky: false,
			lockOffline: false,
		},
	],
	...EVERY_STATE.filter(
		([, state]) => state.kind !== "sending" && state.kind !== "waking"
	).map(([name, state]): Row => [
		`${name} ignores finished`,
		state,
		finishedEvent(true),
		LOCKABLE,
		state,
	]),
];

const tickRows: Row[] = [
	[
		"open takes the new remaining time",
		OPEN,
		{ type: "tick", remainingMs: TICK_MS },
		BUZZER,
		{ kind: "open", durationMs: DURATION_MS, remainingMs: TICK_MS },
	],
	...EVERY_STATE.filter(([, state]) => state.kind !== "open").map(
		([name, state]): Row => [
			`${name} ignores tick`,
			state,
			{ type: "tick", remainingMs: TICK_MS },
			BUZZER,
			state,
		]
	),
];

const elapsedRows: Row[] = [
	[
		"running unlock on lockable settles to lock",
		RUNNING_UNLOCK,
		{ type: "elapsed" },
		LOCKABLE,
		SETTLING_LOCK,
	],
	[
		"running lock on lockable settles to unlock",
		RUNNING_LOCK,
		{ type: "elapsed" },
		LOCKABLE,
		SETTLING_UNLOCK,
	],
	[
		"running unlock on plain door offers lock",
		RUNNING_UNLOCK,
		{ type: "elapsed" },
		PLAIN,
		IDLE_LOCK,
	],
	[
		"open on buzzer offers unlock",
		OPEN,
		{ type: "elapsed" },
		BUZZER,
		IDLE_UNLOCK,
	],
	[
		"open on lockable settles to unlock",
		OPEN,
		{ type: "elapsed" },
		LOCKABLE,
		SETTLING_UNLOCK,
	],
	[
		"non-sticky result on lockable settles, same action",
		RESULT_PLAIN_UNLOCK,
		{ type: "elapsed" },
		LOCKABLE,
		SETTLING_UNLOCK,
	],
	[
		"non-sticky result on plain door offers same action",
		RESULT_PLAIN_LOCK,
		{ type: "elapsed" },
		PLAIN,
		IDLE_LOCK,
	],
	[
		"sticky result unchanged",
		RESULT_STICKY_UNLOCK,
		{ type: "elapsed" },
		LOCKABLE,
		RESULT_STICKY_UNLOCK,
	],
	[
		"sticky lock result unchanged",
		RESULT_STICKY_LOCK,
		{ type: "elapsed" },
		PLAIN,
		RESULT_STICKY_LOCK,
	],
	...EVERY_STATE.filter(
		([, state]) => !["running", "open", "result"].includes(state.kind)
	).map(([name, state]): Row => [
		`${name} ignores elapsed`,
		state,
		{ type: "elapsed" },
		LOCKABLE,
		state,
	]),
];

const dismissRows: Row[] = [
	[
		"sticky result on lockable settles",
		RESULT_STICKY_UNLOCK,
		{ type: "dismiss" },
		LOCKABLE,
		SETTLING_UNLOCK,
	],
	[
		"sticky lock result on plain door offers lock",
		RESULT_STICKY_LOCK,
		{ type: "dismiss" },
		PLAIN,
		IDLE_LOCK,
	],
	[
		"non-sticky result unchanged",
		RESULT_PLAIN_UNLOCK,
		{ type: "dismiss" },
		LOCKABLE,
		RESULT_PLAIN_UNLOCK,
	],
	...EVERY_STATE.filter(([, state]) => state.kind !== "result").map(
		([name, state]): Row => [
			`${name} ignores dismiss`,
			state,
			{ type: "dismiss" },
			LOCKABLE,
			state,
		]
	),
];

const disableRows: Row[] = [
	...EVERY_STATE.map(([name, state]): Row => [
		`${name} resets on lockable`,
		state,
		{ type: "disable" },
		LOCKABLE,
		PENDING,
	]),
	...EVERY_STATE.map(([name, state]): Row => [
		`${name} resets on plain door`,
		state,
		{ type: "disable" },
		PLAIN,
		IDLE_UNLOCK,
	]),
];

describe("transition", () => {
	it.each(readingRows)(
		"reading: %s",
		(_name, state, event, door, expected) => {
			expect(transition(state, event, door)).toStrictEqual(expected);
		}
	);

	it.each(pressRows)("press: %s", (_name, state, event, door, expected) => {
		expect(transition(state, event, door)).toStrictEqual(expected);
	});

	it.each(acceptedRows)(
		"accepted: %s",
		(_name, state, event, door, expected) => {
			expect(transition(state, event, door)).toStrictEqual(expected);
		}
	);

	it.each(reactedRows)(
		"reacted: %s",
		(_name, state, event, door, expected) => {
			expect(transition(state, event, door)).toStrictEqual(expected);
		}
	);

	it.each(finishedRows)(
		"finished: %s",
		(_name, state, event, door, expected) => {
			expect(transition(state, event, door)).toStrictEqual(expected);
		}
	);

	it.each(tickRows)("tick: %s", (_name, state, event, door, expected) => {
		expect(transition(state, event, door)).toStrictEqual(expected);
	});

	it.each(elapsedRows)(
		"elapsed: %s",
		(_name, state, event, door, expected) => {
			expect(transition(state, event, door)).toStrictEqual(expected);
		}
	);

	it.each(dismissRows)(
		"dismiss: %s",
		(_name, state, event, door, expected) => {
			expect(transition(state, event, door)).toStrictEqual(expected);
		}
	);

	it.each(disableRows)(
		"disable: %s",
		(_name, state, event, door, expected) => {
			expect(transition(state, event, door)).toStrictEqual(expected);
		}
	);
});

describe("fromReading", () => {
	it.each<[string, Parameters<typeof fromReading>[0], SlotState]>([
		["no reading yet", undefined, PENDING],
		["locked", "locked", IDLE_UNLOCK],
		["unlocked", "unlocked", IDLE_LOCK],
		["unlocking", "unlocking", MOVING_UNLOCK],
		["locking", "locking", MOVING_LOCK],
		["offline", "offline", NOTICE_OFFLINE],
		["no-provider", "no-provider", NOTICE_NO_PROVIDER],
		["unknown", "unknown", IDLE_BOTH],
	])("%s", (_name, reading, expected) => {
		expect(fromReading(reading)).toStrictEqual(expected);
	});
});

describe("initialState", () => {
	it.each<[string, DoorTraits, SlotState]>([
		["lockable door waits for a reading", LOCKABLE, PENDING],
		["buzzer offers unlock", BUZZER, IDLE_UNLOCK],
		["plain door offers unlock", PLAIN, IDLE_UNLOCK],
	])("%s", (_name, door, expected) => {
		expect(initialState(door)).toStrictEqual(expected);
	});
});

describe("isHeld", () => {
	it.each<[string, SlotState, boolean]>([
		["pending", PENDING, false],
		["idle", IDLE_UNLOCK, false],
		["notice", NOTICE_OFFLINE, false],
		["inMotion", MOVING_UNLOCK, false],
		["sending", SENDING_UNLOCK, true],
		["waking", WAKING_UNLOCK, true],
		["running", RUNNING_UNLOCK, true],
		["open", OPEN, true],
		["settling", SETTLING_UNLOCK, false],
		["result", RESULT_STICKY_UNLOCK, true],
	])("%s is held: %s", (_name, state, expected) => {
		expect(isHeld(state)).toBe(expected);
	});
});

describe("opposite", () => {
	it.each<[string, "unlock" | "lock", "unlock" | "lock"]>([
		["unlock flips to lock", "unlock", "lock"],
		["lock flips to unlock", "lock", "unlock"],
	])("%s", (_name, action, expected) => {
		expect(opposite(action)).toBe(expected);
	});
});
