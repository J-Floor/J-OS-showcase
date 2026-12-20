import { useAction } from "convex-solidjs";
import { createEffect, on } from "solid-js";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import type { DoorAttemptView } from "../../../convex/lib/activity/doorDetail.ts";
import { canLock, type LockSlot } from "../../../convex/lib/doorLocks.ts";
import { type DoorAction } from "../../../convex/lib/doorProvider.ts";
import { call } from "../../lib/call.ts";
import { LOCK_SLOTS, slotInfo } from "../../shared/doors/lockSlots.ts";

import { type DoorSlots } from "./createDoorSlots.ts";
import { createDoorAttempt, type DoorAttemptWatch } from "./doorAttempt.ts";
import {
	ACTION_COPY,
	NOT_CONFIGURED_CODE,
	type RefusalStatus,
	noResponseText,
	offsiteText,
	resultText,
} from "./doorCopy.ts";
import { type createDoorPositions } from "./doorPositions.ts";
import { type SlotResult } from "./doorSlotMachine.ts";
import { fetchPresenceToken } from "./presence.ts";

/** Numbers each slot's taps. A step that resumes after its slot's flow
 *  moved on belongs to a flow nobody is waiting for, and dispatches nothing.
 *  A disable needs no new number: the machine ignores flow events outside
 *  `sending` and `waking`. */
function createFlows() {
	const numbers: Record<LockSlot, number> = { downstairs: 0, upstairs: 0 };
	return {
		/** Starts a new flow on `slot`; the returned check says whether it is
		 *  still the slot's newest. */
		begin(slot: LockSlot): () => boolean {
			numbers[slot] += 1;
			const flow = numbers[slot];
			return () => numbers[slot] === flow;
		},
	};
}

/** What a refused action shows: a debounced tap is a no-op, the rest warn. */
function refusalResult(
	slot: LockSlot,
	action: DoorAction,
	status: RefusalStatus,
	contacts: string | null
): SlotResult {
	return {
		tone: status === "debounced" ? "neutral" : "warning",
		text: resultText(status, slotInfo(slot).label, action, contacts),
		lockOffline: status === "offline",
	};
}

/** What a tap shows when the presence check gave no token: the check
 *  failed, or this device is off the J floor network. */
function presenceResult(
	action: DoorAction,
	presence: Awaited<ReturnType<typeof fetchPresenceToken>>
): SlotResult {
	if (presence.isErr())
		return {
			tone:
				presence.error.code === NOT_CONFIGURED_CODE
					? "warning"
					: "error",
			text: presence.error.message,
		};
	return {
		tone: "warning",
		text: offsiteText(action),
		link: "wifi",
		sticky: true,
	};
}

/**
 * Each door's attempt subscription, and the action each door is waiting to
 * hear back about: set from the server accepting it until its attempt says
 * how the door reacted.
 */
function createDoorAttempts(
	slots: DoorSlots,
	finish: (slot: LockSlot, result: SlotResult) => void
) {
	const attempts: Record<LockSlot, DoorAttemptWatch> = {
		downstairs: createDoorAttempt(),
		upstairs: createDoorAttempt(),
	};
	const awaiting = new Map<LockSlot, DoorAction>();
	for (const { slot } of LOCK_SLOTS)
		createEffect(
			on(attempts[slot].result, (view) => {
				settle(slot, view);
			})
		);

	/** Ends the wait on `slot`'s attempt once the server knows how it went:
	 *  the door reacted (its hold starts, counted from now), it never did, or
	 *  there is no attempt to follow. While the attempt loads or is still
	 *  `accepted`, the slot keeps waiting. */
	function settle(slot: LockSlot, view: DoorAttemptView | null | undefined) {
		const action = awaiting.get(slot);
		if (
			action === undefined ||
			view === undefined ||
			// oxlint-disable-next-line no-domain-decisions -- keeps the slot waiting while the attempt is still accepted; the view animates that wait
			view?.actuation === "accepted"
		)
			return;
		awaiting.delete(slot);
		attempts[slot].stop();
		if (view === null) {
			finish(slot, { tone: "neutral", text: ACTION_COPY[action].sent });
			return;
		}
		// oxlint-disable-next-line no-domain-decisions -- shows the unconfirmed warning in place of the hold; the view words that one state differently
		if (view.actuation === "unconfirmed") {
			finish(slot, {
				tone: "warning",
				text: noResponseText(slotInfo(slot).label),
			});
			return;
		}
		slots.dispatch(slot, { type: "reacted", durationMs: view.durationMs });
	}

	return {
		/** Stops following `slot`'s attempt. */
		cancel(slot: LockSlot) {
			awaiting.delete(slot);
			attempts[slot].stop();
		},
		/** Follows the attempt the server accepted for `action` on `slot`. */
		follow(
			slot: LockSlot,
			action: DoorAction,
			attemptId: Id<"activityLog">
		) {
			awaiting.set(slot, action);
			attempts[slot].watch(attemptId);
		},
	};
}

/**
 * Sends a door's unlock or lock and follows it to the end. Each tap fetches a
 * fresh presence token (proof this device is on the J floor network) and
 * hands it to the action. Once the server accepts the action, the door's
 * attempt (`log.attempt`) is followed, and the slot's state machine
 * (`createDoorSlots`) moves on when the door actually reacts. The hold then
 * runs for `durationMs` on the phone's own clock, from the moment the reaction
 * arrives: the attempt's `actuatedAt` is the server's clock, and a phone's
 * can be seconds off. A door that never reacts says so.
 */
export function createDoorActuation(options: {
	slots: DoorSlots;
	doors: ReturnType<typeof createDoorPositions>;
	/** The door contacts line for an offline lock; null when not configured. */
	contacts: () => string | null;
}) {
	const { slots, doors, contacts } = options;
	const unlock = useAction(api.doorActions.unlockDoor);
	const lock = useAction(api.doorActions.lockDoor);
	const flows = createFlows();

	/** Ends `slot`'s flow with a result the slot shows. */
	function finish(slot: LockSlot, result: SlotResult) {
		slots.dispatch(slot, { type: "finished", ...result });
	}
	const attempts = createDoorAttempts(slots, finish);

	/** Sends the action with the presence token and follows the attempt it
	 *  opens. A step resuming after its flow moved on dispatches nothing. */
	async function send(
		slot: LockSlot,
		action: DoorAction,
		presence: string,
		isCurrent: () => boolean
	) {
		const run = { lock, unlock }[action];
		const result = await call(
			run.mutateAsync({ lock: slot, presence }),
			ACTION_COPY[action].errorFallback
		);
		if (!isCurrent()) return;
		if (result.isErr()) {
			finish(slot, {
				tone: "error",
				text: result.error.message,
			});
			return;
		}
		const outcome = result.value;
		if (outcome.status !== "ok") {
			finish(
				slot,
				refusalResult(slot, action, outcome.status, contacts())
			);
			return;
		}
		if (outcome.attemptId === null) {
			finish(slot, {
				tone: "neutral",
				text: ACTION_COPY[action].sent,
			});
			return;
		}
		slots.dispatch(slot, { type: "accepted" });
		if (slots.state(slot).kind !== "waking") return;
		attempts.follow(slot, action, outcome.attemptId);
	}

	async function actuate(slot: LockSlot, action: DoorAction) {
		slots.dispatch(slot, { type: "press", action });
		if (slots.state(slot).kind !== "sending") return;
		const isCurrent = flows.begin(slot);
		if (canLock(slot)) doors.reset(slot);
		attempts.cancel(slot);
		const presence = await fetchPresenceToken(
			ACTION_COPY[action].errorFallback
		);
		if (!isCurrent()) return;
		if (presence.isErr() || presence.value === null) {
			finish(slot, presenceResult(action, presence));
			return;
		}
		await send(slot, action, presence.value, isCurrent);
	}

	return { actuate };
}
