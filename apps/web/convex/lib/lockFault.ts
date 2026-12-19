// What is wrong with one lock, as a pure state machine: no Convex, no fetch.
// The 10-minute door poll feeds it one reading per lock
// (`lockFaults.advance`) and tells the board when the phase asks for
// something new (`notify/doorPoll.ts`).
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
type BatteryFault = Extract<
	LockFaultState,
	{ phase: "batteryLow" | "batteryDead" }
>;

export const HEALTHY: LockFaultState = { phase: "healthy" };

function isBatteryFault(state: LockFaultState): state is BatteryFault {
	return state.phase === "batteryLow" || state.phase === "batteryDead";
}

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

function afterReading(state: LockFaultState, reading: Reading): LockFaultState {
	if (isBatteryFault(state)) return afterBatteryFault(state, reading);
	const { online, battery, responding } = reading;
	if (battery?.low)
		return { phase: online && responding ? "batteryLow" : "batteryDead" };
	if (!online) return { phase: "offline" };
	return responding ? HEALTHY : { phase: "unresponsive" };
}

/** Without a reading, only the app's own attempts say anything new. */
function afterFailedRead(
	state: LockFaultState,
	isResponding: boolean
): LockFaultState {
	switch (state.phase) {
		case "healthy":
		case "unresponsive":
			return isResponding ? HEALTHY : { phase: "unresponsive" };
		case "batteryLow":
			return isResponding ? state : { ...state, phase: "batteryDead" };
		case "batteryDead":
		case "offline":
			return state;
	}
}

export function transition(
	state: LockFaultState,
	event: LockFaultEvent
): LockFaultState {
	return event.type === "READ"
		? afterReading(state, event)
		: afterFailedRead(state, event.responding);
}

/** Whether this step ended a battery fault, so attempts made before it no
 *  longer say anything about the lock. */
export function batteryCleared(
	before: LockFaultState,
	after: LockFaultState
): boolean {
	return isBatteryFault(before) && after.phase === "healthy";
}
