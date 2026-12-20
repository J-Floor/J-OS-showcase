// What is wrong with one lock, as a pure state machine: no Convex, no fetch.
// The 10-minute door poll feeds it one reading per lock
// (`lockFaults.advance`) and tells the board when the phase asks for
// something new (`notify/doorPoll.ts`).
import { machine, type NoContext } from "@j-os/machine";
import type { Infer } from "convex/values";

import type { lockFaultState } from "../schema.ts";

import type { LockBattery } from "./doorProvider.ts";

/** How long a battery must read normal before a battery fault clears. A
 *  nearly flat battery flips between low and normal. */
export const BATTERY_CLEAR_MS = 3_600_000;

/** `batteryLow`: the battery is low and the lock still works.
 *  `batteryDead`: the battery is low and the lock stopped working, offline or
 *  not. `offline`: the provider cannot reach it. `unresponsive`: it takes the
 *  app's commands and never moves. */
export type LockFaultState = Infer<typeof lockFaultState>;
export type LockFaultPhase = LockFaultState["phase"];

/** `battery` is the last one the lock reported, also while it is offline.
 *  `responding`: whether its door still moves for the app's commands. */
export type LockFaultEvent =
	| {
			type: "READ";
			online: boolean;
			battery?: LockBattery | undefined;
			responding: boolean;
			at: number;
	  }
	| { type: "READ_FAILED"; responding: boolean };

type Reading = Extract<LockFaultEvent, { type: "READ" }>;
type ReadFailed = Extract<LockFaultEvent, { type: "READ_FAILED" }>;
type BatteryFault = Extract<
	LockFaultState,
	{ phase: "batteryLow" | "batteryDead" }
>;
type LowBattery = Extract<LockFaultState, { phase: "batteryLow" }>;

export const HEALTHY: LockFaultState = { phase: "healthy" };

/** When the battery of a faulty lock started reading normal, or undefined
 *  while this reading does not show a normal one. */
function normalSince(state: BatteryFault, reading: Reading) {
	return reading.online && reading.battery?.low === false
		? (state.normalSince ?? reading.at)
		: undefined;
}

/** A lock already in a battery fault. `batteryDead` holds until the battery
 *  is normal, so a lock that drops in and out on a flat one is one fault. */
function afterBatteryFault(
	state: BatteryFault,
	reading: Reading
): LockFaultState {
	const since = normalSince(state, reading);
	if (since !== undefined && reading.at - since >= BATTERY_CLEAR_MS)
		return HEALTHY;
	const isWorking = reading.online && reading.responding;
	return {
		phase: isWorking ? state.phase : "batteryDead",
		...(since !== undefined && { normalSince: since }),
	};
}

/** A lock that is not in a battery fault: the reading decides. */
function afterReading(
	_state: LockFaultState,
	reading: Reading
): LockFaultState {
	const { online, battery, responding } = reading;
	if (battery?.low)
		return { phase: online && responding ? "batteryLow" : "batteryDead" };
	if (!online) return { phase: "offline" };
	return responding ? HEALTHY : { phase: "unresponsive" };
}

/** Without a reading, only the app's own attempts say anything new. */
function afterFailedRead(
	_state: LockFaultState,
	event: ReadFailed
): LockFaultState {
	return event.responding ? HEALTHY : { phase: "unresponsive" };
}

/** A low battery whose door the app can no longer move is dead. */
function lowBatteryFailedRead(
	state: LowBattery,
	event: ReadFailed
): LockFaultState {
	return event.responding ? state : { ...state, phase: "batteryDead" };
}

const lockFaultMachine = machine<
	LockFaultState,
	LockFaultEvent,
	NoContext,
	"phase"
>({
	name: "lock fault",
	tag: "phase",
})
	.groups({ battery: ["batteryLow", "batteryDead"] })
	.on({
		healthy: { READ: afterReading, READ_FAILED: afterFailedRead },
		unresponsive: { READ: afterReading, READ_FAILED: afterFailedRead },
		battery: { READ: afterBatteryFault, READ_FAILED: "ignore" },
		batteryLow: { READ_FAILED: lowBatteryFailedRead },
		offline: { READ: afterReading, READ_FAILED: "ignore" },
	});

export const transition = lockFaultMachine.transition;

function isBatteryFault(state: LockFaultState): state is BatteryFault {
	return lockFaultMachine.isIn(state, "battery");
}

/** Whether this step ended a battery fault, so attempts made before it no
 *  longer say anything about the lock. */
export function batteryCleared(
	before: LockFaultState,
	after: LockFaultState
): boolean {
	return isBatteryFault(before) && after.phase === "healthy";
}

/** What the shared state says about one lock's door, for the card and the
 *  board: `offline` (the provider could not reach it at its last read),
 *  `notResponding` (its door stopped moving for the app's commands), or
 *  `working`. `schema.lockCondition` is a different, older validator. */
export type StoredLockCondition = "working" | "offline" | "notResponding";

/** The lock's condition from its stored row (`lockFaults`). The first rule
 *  that fits decides: a row whose `online` is false is `offline`, a row whose
 *  door does not respond is `notResponding`, anything else, or no row, is
 *  `working`. A row without `online` is not known to be offline. The phase
 *  is not read: a battery fault that lasts on a lock that works says nothing
 *  about the lock's condition. */
export function storedLockCondition(
	row: { online?: boolean | undefined; responding: boolean } | undefined
): StoredLockCondition {
	if (row?.online === false) return "offline";
	if (row && !row.responding) return "notResponding";
	return "working";
}
