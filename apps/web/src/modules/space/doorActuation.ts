import { useAction } from "convex-solidjs";
import { createEffect, on } from "solid-js";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import type { DoorAttemptView } from "../../../convex/doorLog.ts";
import {
	LOCK_CAPABILITIES,
	canLock,
	type LockSlot,
} from "../../../convex/lib/doorLocks.ts";
import { type DoorAction } from "../../../convex/lib/doorProvider.ts";
import { call } from "../../lib/call.ts";
import { LOCK_SLOTS, slotInfo } from "../../shared/doors/lockSlots.ts";

import { createDoorAttempt, type DoorAttemptWatch } from "./doorAttempt.ts";
import {
	ACTION_COPY,
	NOT_CONFIGURED_CODE,
	SENDING_TEXT,
	WAKING_TEXT,
	type RefusalStatus,
	noResponseText,
	offsiteText,
	openText,
	resultText,
} from "./doorCopy.ts";
import { type createDoorPositions } from "./doorPositions.ts";
import { type DoorStatusHolds } from "./doorStatusHolds.ts";
import { fetchPresenceToken } from "./presence.ts";

const STATUS_HOLD_MS = 5000;

function holdWarning(holds: DoorStatusHolds, slot: LockSlot, text: string) {
	holds.hold(slot, { tone: "warning", text }, STATUS_HOLD_MS);
}

function holdError(holds: DoorStatusHolds, slot: LockSlot, text: string) {
	holds.hold(slot, { tone: "error", text }, STATUS_HOLD_MS);
}

/** The provider took the command, but there is no attempt to follow: the
 *  door still acts, so this is not a failure to retry. */
function holdSentUnfollowed(
	holds: DoorStatusHolds,
	slot: LockSlot,
	action: DoorAction
) {
	holds.hold(
		slot,
		{ tone: "muted", text: ACTION_COPY[action].sent },
		STATUS_HOLD_MS
	);
}

/** Holds the refusal's status when the server did not accept the action. */
function holdRefusal(
	holds: DoorStatusHolds,
	slot: LockSlot,
	action: DoorAction,
	refusal: { status: RefusalStatus; contacts: string | null }
) {
	holds.hold(
		slot,
		{
			tone: refusal.status === "debounced" ? "muted" : "warning",
			text: resultText(
				refusal.status,
				slotInfo(slot).label,
				action,
				refusal.contacts
			),
		},
		STATUS_HOLD_MS
	);
}

/**
 * Each door's attempt subscription, and the action each door is waiting to
 * hear back about: set from the server accepting it until its attempt says
 * how the door reacted.
 */
function createDoorAttempts(holds: DoorStatusHolds) {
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
	 *  the door reacted (hold for `durationMs`, counted from now), it never
	 *  did, or there is no attempt to follow. While the attempt loads or is
	 *  still `accepted`, the slot keeps waiting. */
	function settle(slot: LockSlot, view: DoorAttemptView | null | undefined) {
		const action = awaiting.get(slot);
		if (
			action === undefined ||
			view === undefined ||
			// tsgolint-disable-next-line no-domain-decisions -- keeps the slot waiting while the attempt is still accepted; the view animates that wait
			view?.actuation === "accepted"
		)
			return;
		awaiting.delete(slot);
		attempts[slot].stop();
		if (view === null) {
			holdSentUnfollowed(holds, slot, action);
			return;
		}
		// tsgolint-disable-next-line no-domain-decisions -- shows the unconfirmed warning in place of the hold; the view words that one state differently
		if (view.actuation === "unconfirmed") {
			holdWarning(holds, slot, noResponseText(slotInfo(slot).label));
			return;
		}
		const isMomentary =
			// tsgolint-disable-next-line no-domain-decisions -- a momentary unlock gets the timed hold; the view animates that hold
			action === "unlock" && LOCK_CAPABILITIES[slot].momentary;
		holds.hold(
			slot,
			{
				tone: "muted",
				text: isMomentary
					? openText(view.durationMs)
					: ACTION_COPY[action].progress,
			},
			view.durationMs,
			isMomentary ? openText : undefined
		);
	}

	return {
		/** Stops following `slot`'s attempt. */
		cancel(slot: LockSlot) {
			awaiting.delete(slot);
			attempts[slot].stop();
		},
		/** Follows the attempt the server accepted for `action` on `slot`. */
		follow(slot: LockSlot, action: DoorAction, attemptId: Id<"doorLog">) {
			awaiting.set(slot, action);
			attempts[slot].watch(attemptId);
		},
	};
}

/**
 * Sends a door's unlock or lock and follows it to the end. Each tap fetches a
 * fresh presence token (proof this device is on the J floor network) and
 * hands it to the action. Once the server accepts the action, the door's
 * attempt (`doorLog.attempt`) is followed and the status says the door is
 * open only after the door has actually reacted. The countdown then runs for
 * `durationMs` on the phone's own clock, from the moment the reaction
 * arrives: the attempt's `actuatedAt` is the server's clock, and a phone's
 * can be seconds off. A door that never reacts says so.
 */
export function createDoorActuation(options: {
	holds: DoorStatusHolds;
	doors: ReturnType<typeof createDoorPositions>;
	/** The door contacts line for an offline lock; null when not configured. */
	contacts: () => string | null;
}) {
	const { holds, doors, contacts } = options;
	const unlock = useAction(api.doorActions.unlockDoor);
	const lock = useAction(api.doorActions.lockDoor);
	const attempts = createDoorAttempts(holds);

	async function actuate(slot: LockSlot, action: DoorAction) {
		if (canLock(slot)) doors.reset(slot);
		holds.release(slot);
		attempts.cancel(slot);
		holds.setStatus(slot, { tone: "muted", text: SENDING_TEXT });
		const { errorFallback } = ACTION_COPY[action];
		const presence = await fetchPresenceToken(errorFallback);
		if (presence.isErr()) {
			const hold =
				presence.error.code === NOT_CONFIGURED_CODE
					? holdWarning
					: holdError;
			hold(holds, slot, presence.error.message);
			return;
		}
		if (presence.value === null) {
			holdWarning(holds, slot, offsiteText(action));
			return;
		}
		const run = { lock, unlock }[action];
		const result = await call(
			run.mutateAsync({ lock: slot, presence: presence.value }),
			errorFallback
		);
		if (result.isErr()) {
			holdError(holds, slot, result.error.message);
			return;
		}
		const outcome = result.value;
		if (outcome.status !== "ok") {
			holdRefusal(holds, slot, action, {
				status: outcome.status,
				contacts: contacts(),
			});
			return;
		}
		if (outcome.attemptId === null) {
			holdSentUnfollowed(holds, slot, action);
			return;
		}
		if (holds.isDisposed()) return;
		holds.setStatus(slot, { tone: "muted", text: WAKING_TEXT });
		attempts.follow(slot, action, outcome.attemptId);
	}

	return { actuate };
}
