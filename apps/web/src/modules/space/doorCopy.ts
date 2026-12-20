import type { FunctionReturnType } from "convex/server";

import type { api } from "../../../convex/_generated/api";
import { type DoorAction } from "../../../convex/lib/doorProvider.ts";
import {
	type DoorError,
	doorMessages,
} from "../../../convex/lib/errors/door.ts";
import { ICONS } from "../../shared/icons.ts";
import { MS_PER_SECOND } from "../../shared/time.ts";

/** Why the server did not accept a door action: every status but "ok". */
export type RefusalStatus = Exclude<
	FunctionReturnType<typeof api.doorActions.unlockDoor>,
	{ status: "ok" }
>["status"];

export const SENDING_TEXT = "Sending…";
export const WAKING_TEXT = "Waking the door…";
export const CHECKING_TEXT = "Checking the door…";
export const NOT_CONFIGURED_TEXT = doorMessages.DoorNotConfigured;
export const NOT_CONFIGURED_CODE =
	"DoorNotConfigured" satisfies DoorError["type"];
export const PROVIDER_NOT_CONFIGURED_CODE =
	"DoorProviderNotConfigured" satisfies DoorError["type"];
/** The copy and icon of each action, so nothing else branches on which. */
export const ACTION_COPY: Record<
	DoorAction,
	{
		label: string;
		icon: string;
		progress: string;
		verb: string;
		sent: string;
		errorFallback: string;
	}
> = {
	unlock: {
		label: "Unlock",
		icon: ICONS.unlock,
		progress: "Door is unlocking",
		verb: "opening",
		sent: "Sent — the door should open shortly.",
		errorFallback: "Couldn't open the door.",
	},
	lock: {
		label: "Lock",
		icon: ICONS.lock,
		progress: "Door is locking",
		verb: "locking",
		sent: "Sent — the door should lock shortly.",
		errorFallback: "Couldn't lock the door.",
	},
};
export function offsiteText(action: DoorAction): string {
	return `Join the J floor Wi-Fi to ${action}.`;
}

export function openText(remainingMs: number): string {
	return `Open — pull now (${Math.max(1, Math.ceil(remainingMs / MS_PER_SECOND))}s)`;
}

export function noResponseText(label: string): string {
	return `${label} door didn't respond — try again.`;
}

/** Who to contact when the door contacts are not configured. */
const FALLBACK_CONTACTS = "the board";

export function offlineText(label: string, contacts: string | null): string {
	return `${label} lock is disconnected — contact ${contacts ?? FALLBACK_CONTACTS} for the key box code.`;
}

/** The warning above a door that is not responding. `isLockOnly` when Lock is
 *  the one offer: then there is nothing to unlock, so it says to lock. */
export function troubleText(
	label: string,
	isLockOnly: boolean,
	contacts: string | null
): string {
	if (isLockOnly) return `${label} door is having trouble. Try locking.`;
	return `${label} door is having trouble. Try unlocking, or contact ${contacts ?? FALLBACK_CONTACTS} for the key box code.`;
}

/** Copy for the statuses the unlock and lock actions return besides "ok". */
export function resultText(
	status: RefusalStatus,
	label: string,
	action: DoorAction,
	contacts: string | null
): string {
	const { verb } = ACTION_COPY[action];
	switch (status) {
		case "debounced":
			return `${label} door is already ${verb}.`;
		case "offline":
			return offlineText(label, contacts);
		case "busy":
			return `${label} door is still ${verb} — wait a few seconds before trying again.`;
	}
}
