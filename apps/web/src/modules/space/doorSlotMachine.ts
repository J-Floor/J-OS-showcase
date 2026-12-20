import { machine } from "@j-os/machine";

import { type DoorAction } from "../../../convex/lib/doorProvider.ts";

import { type DoorReading } from "./doorPositions.ts";

/** What the slot needs to know about its door. */
export type DoorTraits = { canLock: boolean; momentary: boolean };

type ResultTone = "neutral" | "warning" | "error";

/** A result's Wi-Fi link: it points at the Wi-Fi card, or it has none. */
export type ResultLink = "wifi" | null;

/** A slot's result once its action's flow ends. A result without `link` has
 *  none; one without `sticky` clears itself on its timer. `lockOffline`: the
 *  press was refused because the lock is offline, so the result says so and
 *  the "not responding" warning stays off the slot. */
export type SlotResult = {
	tone: ResultTone;
	text: string;
	link?: ResultLink;
	sticky?: boolean;
	lockOffline?: boolean;
};

/** One door's slot: what it shows and what it is waiting for. */
export type SlotState =
	| { kind: "pending" }
	| { kind: "idle"; offer: DoorAction | "both" }
	| { kind: "notice"; notice: "offline" | "no-provider" }
	| { kind: "inMotion"; action: DoorAction }
	| { kind: "sending"; action: DoorAction }
	| { kind: "waking"; action: DoorAction }
	| { kind: "running"; action: DoorAction; durationMs: number }
	| { kind: "open"; durationMs: number; remainingMs: number }
	| { kind: "settling"; next: DoorAction }
	| ({ kind: "result"; action: DoorAction } & Required<SlotResult>);

export type SlotEvent =
	| { type: "reading"; reading: DoorReading | undefined }
	| { type: "press"; action: DoorAction }
	| { type: "accepted" }
	| { type: "reacted"; durationMs: number }
	| ({ type: "finished" } & SlotResult)
	| { type: "tick"; remainingMs: number }
	| { type: "elapsed" }
	| { type: "dismiss" }
	| { type: "disable" };

const OPPOSITE: Record<DoorAction, DoorAction> = {
	unlock: "lock",
	lock: "unlock",
};

export function opposite(action: DoorAction): DoorAction {
	return OPPOSITE[action];
}

/** Whether a press of `action` is taken in `state`: an idle slot that offers
 *  that action, or the unknown position's pair. The machine and the door's
 *  keys both ask this, so a key is live exactly when a press goes through. */
export function canPress(state: SlotState, action: DoorAction): boolean {
	return (
		state.kind === "idle" &&
		(state.offer === "both" || state.offer === action)
	);
}

export function initialState(door: DoorTraits): SlotState {
	return door.canLock
		? { kind: "pending" }
		: { kind: "idle", offer: "unlock" };
}

/** The state a bolt reading calls for. */
export function fromReading(reading: DoorReading | undefined): SlotState {
	switch (reading) {
		case undefined:
			return { kind: "pending" };
		case "locked":
			return { kind: "idle", offer: "unlock" };
		case "unlocked":
			return { kind: "idle", offer: "lock" };
		case "unlocking":
			return { kind: "inMotion", action: "unlock" };
		case "locking":
			return { kind: "inMotion", action: "lock" };
		case "offline":
			return { kind: "notice", notice: "offline" };
		case "no-provider":
			return { kind: "notice", notice: "no-provider" };
		case "unknown":
			return { kind: "idle", offer: "both" };
	}
}

/** Where a door goes once an action's flow is over: a lockable door
 *  re-reads its bolt, offering `next` meanwhile; any other door offers
 *  `next` straight away. */
function afterFlow(door: DoorTraits, next: DoorAction): SlotState {
	return door.canLock
		? { kind: "settling", next }
		: { kind: "idle", offer: next };
}

type Idle = Extract<SlotState, { kind: "idle" }>;
type Settling = Extract<SlotState, { kind: "settling" }>;
type Sending = Extract<SlotState, { kind: "sending" }>;
type Flight = Extract<SlotState, { kind: "sending" | "waking" }>;
type Waking = Extract<SlotState, { kind: "waking" }>;
type Open = Extract<SlotState, { kind: "open" }>;
type Result = Extract<SlotState, { kind: "result" }>;
type FinishedEvent = Extract<SlotEvent, { type: "finished" }>;

function readFree(
	state: SlotState,
	reading: DoorReading | undefined,
	door: DoorTraits
): SlotState {
	return door.canLock ? fromReading(reading) : state;
}

function readSettling(
	state: Settling,
	reading: DoorReading | undefined,
	door: DoorTraits
): SlotState {
	return !door.canLock || reading === undefined
		? state
		: fromReading(reading);
}

function pressIdle(state: Idle, action: DoorAction): SlotState {
	return canPress(state, action) ? { kind: "sending", action } : state;
}

function wake(state: Sending): SlotState {
	return { kind: "waking", action: state.action };
}

function reactTo(
	state: Waking,
	durationMs: number,
	door: DoorTraits
): SlotState {
	return door.momentary && state.action === "unlock"
		? { kind: "open", durationMs, remainingMs: durationMs }
		: { kind: "running", action: state.action, durationMs };
}

function finish(state: Flight, event: FinishedEvent): SlotState {
	return {
		kind: "result",
		action: state.action,
		tone: event.tone,
		text: event.text,
		link: event.link ?? null,
		sticky: event.sticky ?? false,
		lockOffline: event.lockOffline ?? false,
	};
}

function tickOpen(state: Open, remainingMs: number): SlotState {
	return { ...state, remainingMs };
}

function dismissResult(state: Result, door: DoorTraits): SlotState {
	return state.sticky ? afterFlow(door, state.action) : state;
}

function elapseResult(state: Result, door: DoorTraits): SlotState {
	return state.sticky ? state : afterFlow(door, state.action);
}

const doorSlotMachine = machine<SlotState, SlotEvent, DoorTraits>({
	name: "door slot",
})
	.groups({
		free: ["pending", "idle", "notice", "inMotion", "settling"],
		held: ["sending", "waking", "running", "open", "result"],
	})
	.on({
		free: {
			reading: (state, event, door) =>
				readFree(state, event.reading, door),
			press: "ignore",
			accepted: "ignore",
			reacted: "ignore",
			finished: "ignore",
			tick: "ignore",
			elapsed: "ignore",
			dismiss: "ignore",
			disable: (_state, _event, door) => initialState(door),
		},
		idle: {
			press: (state, event) => pressIdle(state, event.action),
		},
		settling: {
			reading: (state, event, door) =>
				readSettling(state, event.reading, door),
		},
		held: {
			reading: "ignore",
			press: "ignore",
			accepted: "ignore",
			reacted: "ignore",
			finished: "ignore",
			tick: "ignore",
			elapsed: "ignore",
			dismiss: "ignore",
			disable: (_state, _event, door) => initialState(door),
		},
		sending: {
			accepted: wake,
			finished: finish,
		},
		waking: {
			reacted: (state, event, door) =>
				reactTo(state, event.durationMs, door),
			finished: finish,
		},
		running: {
			elapsed: (state, _event, door) =>
				afterFlow(door, opposite(state.action)),
		},
		open: {
			tick: (state, event) => tickOpen(state, event.remainingMs),
			elapsed: (_state, _event, door) => afterFlow(door, "unlock"),
		},
		result: {
			elapsed: (state, _event, door) => elapseResult(state, door),
			dismiss: (state, _event, door) => dismissResult(state, door),
		},
	});

/** Whether an action holds the slot: readings and routine reads wait. */
export function isHeld(state: SlotState): boolean {
	return doorSlotMachine.isIn(state, "held");
}

export const transition = doorSlotMachine.transition;
