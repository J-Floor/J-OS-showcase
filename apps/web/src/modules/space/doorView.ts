import { type ButtonProgress } from "@j-os/design-system";

import { type LockSlot } from "../../../convex/lib/doorLocks.ts";
import { type DoorAction } from "../../../convex/lib/doorProvider.ts";
import { slotInfo } from "../../shared/doors/lockSlots.ts";

import {
	ACTION_COPY,
	CHECKING_TEXT,
	NOT_CONFIGURED_TEXT,
	SENDING_TEXT,
	WAKING_TEXT,
	offlineText,
	openText,
} from "./doorCopy.ts";
import { type ResultLink, type SlotState } from "./doorSlotMachine.ts";

export type Side = "first" | "second";
export type Exit = "start" | "end";
type Busy = Extract<
	SlotState,
	{ kind: "inMotion" | "sending" | "waking" | "settling" }
>;

/** What a slot's buttons call back, and what they show. */
type ViewContext = {
	slot: LockSlot;
	/** Who to contact for an offline lock's key box code; null when unset. */
	contacts: () => string | null;
	onPress: (action: DoorAction) => void;
	onDismiss: () => void;
};

/** A result's line, and the Wi-Fi link it may carry. */
export type ButtonMessage = string | { text: string; link: ResultLink };

/** What one ProgressButton of a slot shows. */
export type ButtonView = {
	action: DoorAction;
	label: string;
	ariaLabel?: string | undefined;
	open: boolean;
	progress?: ButtonProgress | undefined;
	message?: ButtonMessage | undefined;
	onClick?: (() => void) | undefined;
	onDismiss?: (() => void) | undefined;
};

export const EMPTY_VIEW: ButtonView = {
	action: "unlock",
	label: "",
	open: false,
};

/** The action each side of an unknown position's pair presses. */
export const SIDE_ACTION: Record<Side, DoorAction> = {
	first: "unlock",
	second: "lock",
};
/** The side that renders a state for an action: the pressed button survives. */
const SIDE_OF: Record<DoorAction, Side> = { unlock: "first", lock: "second" };
export const OTHER_SIDE: Record<Side, Side> = {
	first: "second",
	second: "first",
};
export const EXIT_OF: Record<Side, Exit> = { first: "start", second: "end" };
/** Whether the padlock's shackle is raised for an action's own state. */
const OPEN_FOR: Record<DoorAction, boolean> = { unlock: false, lock: true };
const BUSY_TEXT: Record<Busy["kind"], (action: DoorAction) => string> = {
	inMotion: (action) => ACTION_COPY[action].progress,
	sending: () => SENDING_TEXT,
	waking: () => WAKING_TEXT,
	settling: () => CHECKING_TEXT,
};

export function isBothState(state: SlotState): boolean {
	return state.kind === "idle" && state.offer === "both";
}

/** Whether a slot shows the "not responding" warning: any state a person can
 *  act on, or a result of it, so it stays through an action. Not while the
 *  bolt is unread, nor while the offline or no-provider banner holds the slot
 *  (the banner says the lock is out), nor on a result of a press refused as
 *  offline (that result says it). */
export function warningShown(state: SlotState): boolean {
	if (state.kind === "result") return !state.lockOffline;
	return state.kind !== "pending" && state.kind !== "notice";
}

/** The action a state is about, if it has one. */
function actionOf(state: SlotState): DoorAction | undefined {
	if (state.kind === "idle")
		return state.offer === "both" ? undefined : state.offer;
	if (state.kind === "settling") return state.next;
	if (state.kind === "open") return "unlock";
	return "action" in state ? state.action : undefined;
}

/** Whether the warning reads "Try locking": Lock is the only offer, or the
 *  action under way. */
export function warningLockOnly(state: SlotState): boolean {
	return actionOf(state) === "lock";
}

/** Which side renders a state that follows an unknown position's pair. */
export function sideOf(state: SlotState): Side {
	const action = actionOf(state);
	return action === undefined ? "first" : SIDE_OF[action];
}

/** An idle offer's button. A single offer names its door on the label; one
 *  of the unknown position's pair keeps the plain label and names the door
 *  for screen readers only. Pressing it is the same either way. */
export function offerView(
	context: ViewContext,
	action: DoorAction,
	options: { named: boolean }
): ButtonView {
	const { buttonLabel } = slotInfo(context.slot);
	const name = `${ACTION_COPY[action].label} ${buttonLabel}`;
	return {
		action,
		label: options.named ? name : ACTION_COPY[action].label,
		ariaLabel: options.named ? undefined : name,
		open: OPEN_FOR[action],
		onClick: () => {
			context.onPress(action);
		},
	};
}

function noticeView(
	context: ViewContext,
	state: Extract<SlotState, { kind: "notice" }>
): ButtonView {
	const { label } = slotInfo(context.slot);
	return {
		action: "unlock",
		label: ACTION_COPY.unlock.label,
		open: false,
		progress: { state: "done", tone: "warning" },
		message:
			state.notice === "offline"
				? offlineText(label, context.contacts())
				: NOT_CONFIGURED_TEXT,
	};
}

/** The button a state holds while its action runs out: the countdown, the
 *  open door, or a result. */
function holdView(
	context: ViewContext,
	state: Extract<SlotState, { kind: "running" | "open" | "result" }>
): ButtonView {
	switch (state.kind) {
		case "running":
			return {
				action: state.action,
				label: ACTION_COPY[state.action].label,
				open: !OPEN_FOR[state.action],
				progress: { state: "running", durationMs: state.durationMs },
				message: ACTION_COPY[state.action].progress,
			};
		case "open":
			return {
				action: "unlock",
				label: ACTION_COPY.unlock.label,
				open: true,
				progress: {
					state: "done",
					tone: "success",
					durationMs: state.durationMs,
				},
				message: openText(state.remainingMs),
			};
		case "result":
			return {
				action: state.action,
				label: ACTION_COPY[state.action].label,
				open: OPEN_FOR[state.action],
				progress: { state: "done", tone: state.tone },
				message: { text: state.text, link: state.link },
				onDismiss: state.sticky ? context.onDismiss : undefined,
			};
	}
}

/** The button a state shows, for the side that renders it. */
export function viewOf(
	context: ViewContext,
	state: SlotState
): ButtonView | undefined {
	switch (state.kind) {
		case "pending":
			return undefined;
		case "idle":
			return state.offer === "both"
				? undefined
				: offerView(context, state.offer, { named: true });
		case "notice":
			return noticeView(context, state);
		case "inMotion":
		case "sending":
		case "waking":
		case "settling": {
			const action = actionOf(state);
			if (action === undefined) return undefined;
			return {
				action,
				label: ACTION_COPY[action].label,
				open: OPEN_FOR[action],
				progress: { state: "busy" },
				message: BUSY_TEXT[state.kind](action),
			};
		}
		default:
			return holdView(context, state);
	}
}
