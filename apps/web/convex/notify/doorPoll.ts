import { internal } from "../_generated/api";
import { internalAction, type ActionCtx } from "../_generated/server";
import {
	UNRESPONSIVE_MIN_PEOPLE,
	UNRESPONSIVE_STREAK,
	unresponsiveSlots,
} from "../lib/doorActuation.ts";
import type { LockStatus } from "../lib/doorProvider.ts";
import {
	doorProvider,
	doorProviderConfigured,
} from "../lib/doorProviderEnv.ts";
import { unwrap } from "../lib/result.ts";
import {
	DOOR_ONLINE_ALERT_KEY,
	DOOR_UNRESPONSIVE_ALERT_KEY,
} from "../opsAlerts.ts";

import { alertOnChange } from "./alertOnChange.ts";

function offlineAlert(offline: LockStatus[]) {
	const names = offline.map((lock) => lock.name).join(", ");
	return {
		headline: `${names} offline.`,
		detail:
			offline.length === 1
				? "The lock has dropped off the door provider, so the app cannot open it."
				: "These locks have dropped off the door provider, so the app cannot open them.",
		consequence:
			"Check the lock's power and its Wi-Fi bridge. You will be told when it is back.",
		tag: DOOR_ONLINE_ALERT_KEY,
	};
}

const BACK_ONLINE = {
	headline: "Every door lock is back online.",
	detail: "All configured locks are reachable again.",
	consequence: "Nothing to do.",
	tag: DOOR_ONLINE_ALERT_KEY,
};

function unresponsiveAlert(names: string[]) {
	return {
		headline: `${names.join(", ")} not responding.`,
		detail: `The door provider accepts the app's commands, but the lock has not moved for its last ${UNRESPONSIVE_STREAK} attempts, from ${UNRESPONSIVE_MIN_PEOPLE} or more people. The provider may still report it online.`,
		consequence:
			"Check the lock's power and its Wi-Fi bridge, and try it from the lock's own app over Bluetooth.",
		tag: DOOR_UNRESPONSIVE_ALERT_KEY,
	};
}

const RESPONDS_AGAIN = {
	headline: "Every door responds again.",
	detail: "The app's commands move the locks again.",
	consequence: "Nothing to do.",
	tag: DOOR_UNRESPONSIVE_ALERT_KEY,
};

/** Alerts on locks whose last attempts never moved them
 *  (`unresponsiveSlots`), named as their newest attempt names them. */
async function checkUnresponsive(context: ActionCtx) {
	const attempts = await context.runQuery(
		internal.doorLog.recentAttempts,
		{}
	);
	const slots = unresponsiveSlots(attempts);
	const names = slots.map(
		(slot) =>
			attempts.find((attempt) => attempt.slot === slot)?.lockName ?? slot
	);
	unwrap(
		await alertOnChange(context, {
			key: DOOR_UNRESPONSIVE_ALERT_KEY,
			fingerprint: slots.join(","),
			kind: "doorAlert",
			payloadFor: (decision) =>
				decision === "resolved"
					? RESPONDS_AGAIN
					: unresponsiveAlert(names),
		})
	);
}

/**
 * Two checks on each 10-minute tick. The unresponsive check runs first, so a
 * failed provider read does not hide it. Then one door-provider list call:
 * `opsAlerts.claim` with the sorted offline lock ids as fingerprint decides:
 * `changed` → name the locks that are offline now; `renag` → the same reminder
 * after a week unfixed; `resolved` → all clear; `silent` → nothing. An alert
 * that reached nobody releases the claim, so the next poll retries it. A first
 * run with every lock online records silence, so a fresh deployment does not
 * announce health.
 */
export const poll = internalAction({
	args: {},
	handler: async (context): Promise<null> => {
		if (!doorProviderConfigured()) {
			// oxlint-disable-next-line eslint/no-console -- door provider not configured on this deployment: surface the skipped poll in the Convex logs
			console.log("[door-poll] door provider is not configured; skipped");
			return null;
		}
		await checkUnresponsive(context);
		const provider = unwrap(doorProvider({ requireWrites: false }));
		const locks = unwrap(await provider.readLockStatus());
		const offline = locks
			.filter((lock) => !lock.online)
			// oxlint-disable-next-line eslint/id-length -- conventional comparator parameter names
			.sort((a, b) => a.lockId.localeCompare(b.lockId));
		unwrap(
			await alertOnChange(context, {
				key: DOOR_ONLINE_ALERT_KEY,
				fingerprint: offline.map((lock) => lock.lockId).join(","),
				kind: "doorAlert",
				payloadFor: (decision) =>
					decision === "resolved"
						? BACK_ONLINE
						: offlineAlert(offline),
			})
		);
		return null;
	},
});
