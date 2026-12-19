// What the board reads about a lock, per fault phase. One entry covers every
// lock it names, so locks that fail together share a message.
import {
	UNRESPONSIVE_MIN_PEOPLE,
	UNRESPONSIVE_STREAK,
} from "../lib/doorActuation.ts";
import { BATTERY_CLEAR_MS, type LockFaultPhase } from "../lib/lockFault.ts";

export type DoorAlertCopy = (names: string[]) => {
	headline: string;
	detail: string;
	consequence: string;
};

type Fault = Exclude<LockFaultPhase, "healthy">;

const MINUTE_MS = 60_000;
const BATTERY_CLEAR_MINUTES = BATTERY_CLEAR_MS / MINUTE_MS;

/** The wording for one lock, or for several. */
function byCount(names: string[], one: string, many: string): string {
	return names.length === 1 ? one : many;
}

type Wording = { one: string; many: string };

/** The headline is the locks' names followed by `headline`. */
function allClear(headline: Wording, detail: Wording): DoorAlertCopy {
	return (names) => ({
		headline: `${names.join(", ")} ${byCount(names, headline.one, headline.many)}`,
		detail: byCount(names, detail.one, detail.many),
		consequence: "Nothing to do.",
	});
}

export const FAULT_COPY: Record<Fault, DoorAlertCopy> = {
	batteryLow: (names) => ({
		headline: `${names.join(", ")} battery low.`,
		detail: byCount(
			names,
			"The lock reports a low battery. It stops working when the battery is empty.",
			"These locks report a low battery. They stop working when the battery is empty."
		),
		consequence: byCount(
			names,
			"The door still opens. Change the batteries soon.",
			"The doors still open. Change the batteries soon."
		),
	}),
	batteryDead: (names) => ({
		headline: `${names.join(", ")} stopped working, battery low.`,
		detail: byCount(
			names,
			"The lock is offline or no longer moves, and the last battery it reported was low.",
			"These locks are offline or no longer move, and the last battery they reported was low."
		),
		consequence: byCount(
			names,
			"The app cannot open this door. Change the batteries now.",
			"The app cannot open these doors. Change the batteries now."
		),
	}),
	offline: (names) => ({
		headline: `${names.join(", ")} offline.`,
		detail: byCount(
			names,
			"The lock has dropped off the door provider, so the app cannot open it.",
			"These locks have dropped off the door provider, so the app cannot open them."
		),
		consequence:
			"Check the lock's power and its Wi-Fi bridge. You will be told when it is back.",
	}),
	unresponsive: (names) => ({
		headline: `${names.join(", ")} not responding.`,
		detail: `The door provider accepts the app's commands, but ${byCount(names, "the lock has not moved for its", "these locks have not moved for their")} last ${UNRESPONSIVE_STREAK} attempts, from ${UNRESPONSIVE_MIN_PEOPLE} or more people. The provider may still report ${byCount(names, "it", "them")} online.`,
		consequence:
			"Check the lock's power and its Wi-Fi bridge, and try it from the lock's own app over Bluetooth.",
	}),
};

const BATTERY_FINE = allClear(
	{ one: "battery is fine again.", many: "batteries are fine again." },
	{
		one: `The battery has read normal for ${BATTERY_CLEAR_MINUTES} minutes.`,
		many: `The batteries have read normal for ${BATTERY_CLEAR_MINUTES} minutes.`,
	}
);

/** The all-clear, by the phase that ended. `healthy`: the poll that saw the
 *  recovery stopped before it could tell anyone, so what ended is not known. */
export const ALL_CLEAR_COPY: Record<LockFaultPhase, DoorAlertCopy> = {
	batteryLow: BATTERY_FINE,
	batteryDead: BATTERY_FINE,
	offline: allClear(
		{ one: "is back online.", many: "are back online." },
		{
			one: "The app can reach the lock again.",
			many: "The app can reach these locks again.",
		}
	),
	unresponsive: allClear(
		{ one: "responds again.", many: "respond again." },
		{
			one: "The app's commands move the lock again.",
			many: "The app's commands move these locks again.",
		}
	),
	healthy: allClear(
		{ one: "is working again.", many: "are working again." },
		{
			one: "The lock no longer reports a fault.",
			many: "These locks no longer report a fault.",
		}
	),
};
