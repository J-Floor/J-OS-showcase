import { type DoorAction } from "../../../convex/lib/doorProvider.ts";

import { type DoorReading } from "./doorPositions.ts";

/** What the slot needs to know about its door. */
export type DoorTraits = { canLock: boolean; momentary: boolean };

type ResultTone = "neutral" | "warning" | "error";

/** A result's Wi-Fi link: it points at the Wi-Fi card, or it has none. */
export type ResultLink = "wifi" | null;

/** A slot's result once its action's flow ends. A result without `link` has
 *  none; one without `sticky` clears itself on its timer. */
export type SlotResult = {
	tone: ResultTone;
	text: string;
	link?: ResultLink;
	sticky?: boolean;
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

/** Whether an action holds the slot: readings and routine reads wait. */
export function isHeld(state: SlotState): boolean {
	switch (state.kind) {
		case "sending":
		case "waking":
		case "running":
		case "open":
		case "result":
			return true;
		default:
			return false;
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

export function transition(
	state: SlotState,
	event: SlotEvent,
	door: DoorTraits
): SlotState {
	switch (event.type) {
		case "disable":
			return initialState(door);
		case "reading":
			return onReading(state, event.reading, door);
		case "press":
			return onPress(state, event.action);
		case "accepted":
			return onAccepted(state);
		case "reacted":
			return onReacted(state, event.durationMs, door);
		case "finished":
			return onFinished(state, event);
		case "tick":
			return onTick(state, event.remainingMs);
		case "elapsed":
			return onElapsed(state, door);
		case "dismiss":
			return onDismiss(state, door);
	}
}

function onTick(state: SlotState, remainingMs: number): SlotState {
	return state.kind === "open" ? { ...state, remainingMs } : state;
}

function onDismiss(state: SlotState, door: DoorTraits): SlotState {
	return state.kind === "result" && state.sticky
		? afterFlow(door, state.action)
		: state;
}

function onReading(
	state: SlotState,
	reading: DoorReading | undefined,
	door: DoorTraits
): SlotState {
	if (!door.canLock || isHeld(state)) return state;
	if (state.kind === "settling" && reading === undefined) return state;
	return fromReading(reading);
}

function onPress(state: SlotState, action: DoorAction): SlotState {
	return canPress(state, action) ? { kind: "sending", action } : state;
}

function onAccepted(state: SlotState): SlotState {
	return state.kind === "sending"
		? { kind: "waking", action: state.action }
		: state;
}

function onReacted(
	state: SlotState,
	durationMs: number,
	door: DoorTraits
): SlotState {
	if (state.kind !== "waking") return state;
	return door.momentary && state.action === "unlock"
		? { kind: "open", durationMs, remainingMs: durationMs }
		: { kind: "running", action: state.action, durationMs };
}

function onFinished(
	state: SlotState,
	event: Extract<SlotEvent, { type: "finished" }>
): SlotState {
	if (state.kind !== "sending" && state.kind !== "waking") return state;
	return {
		kind: "result",
		action: state.action,
		tone: event.tone,
		text: event.text,
		link: event.link ?? null,
		sticky: event.sticky ?? false,
	};
}

function onElapsed(state: SlotState, door: DoorTraits): SlotState {
	switch (state.kind) {
		case "running":
			return afterFlow(door, opposite(state.action));
		case "open":
			return afterFlow(door, "unlock");
		case "result":
			return state.sticky ? state : afterFlow(door, state.action);
		default:
			return state;
	}
}
