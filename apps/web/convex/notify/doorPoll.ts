import { ResultAsync } from "neverthrow";

import { internal } from "../_generated/api";
import { internalAction, type ActionCtx } from "../_generated/server";
import {
	doorProvider,
	doorProviderConfigured,
} from "../lib/doorProviderEnv.ts";
import { errorMessage } from "../lib/errors/caught.ts";
import { doorErrorDetail } from "../lib/errors/door.ts";
import type { NotifyError } from "../lib/errors/notify.ts";
import type { JobResult } from "../lib/jobRun.ts";
import type { LockFaultPhase } from "../lib/lockFault.ts";
import { refuse, unwrap } from "../lib/result.ts";
import type { LockFaultChange } from "../lockFaults.ts";
import { doorAlertKey } from "../opsAlerts.ts";

import { claimAlert, sendClaimed, type NewsClaim } from "./alertOnChange.ts";
import {
	ALL_CLEAR_COPY,
	FAULT_COPY,
	type DoorAlertCopy,
} from "./doorAlertCopy.ts";

/** What the board has to do about a lock in this phase, as its `opsAlerts`
 *  fingerprint: a lock that moves between phases with the same one does not
 *  alert again. */
const FINGERPRINT: Record<LockFaultPhase, string> = {
	healthy: "",
	batteryLow: "battery-low",
	batteryDead: "battery-dead",
	offline: "check",
	unresponsive: "check",
};

function copyFor({ before, after }: LockFaultChange): DoorAlertCopy {
	return after === "healthy" ? ALL_CLEAR_COPY[before] : FAULT_COPY[after];
}

/** Claims the alert of each lock in a group. A claim that fails is logged and
 *  left out, so the locks already claimed still get their message; the next
 *  poll claims it again. */
async function claimGroup(context: ActionCtx, group: LockFaultChange[]) {
	const claims: NewsClaim[] = [];
	const names: string[] = [];
	let hasFailed = false;
	for (const { lockId, name, after } of group) {
		const key = doorAlertKey(lockId);
		const claim = await ResultAsync.fromPromise(
			claimAlert(context, { key, fingerprint: FINGERPRINT[after] }),
			errorMessage
		);
		if (claim.isErr()) {
			// oxlint-disable-next-line eslint/no-console -- the operator reads why a lock's alert did not go out in the Convex logs
			console.error(`[alert] ${key} not claimed: ${claim.error}`);
			hasFailed = true;
			continue;
		}
		if (claim.value.decision === "silent") continue;
		claims.push(claim.value);
		names.push(name);
	}
	return { claims, names, hasFailed };
}

/** Sends one message per copy, so locks with the same news share it. Every
 *  message has its try before a failure fails the poll. */
async function tellBoard(
	context: ActionCtx,
	changes: LockFaultChange[]
): Promise<void> {
	const groups = new Map<DoorAlertCopy, LockFaultChange[]>();
	for (const change of changes) {
		const copy = copyFor(change);
		groups.set(copy, [...(groups.get(copy) ?? []), change]);
	}
	let failure: NotifyError | undefined;
	for (const [copy, group] of groups) {
		const { claims, names, hasFailed } = await claimGroup(context, group);
		if (hasFailed) failure = { type: "AlertNotSent" };
		if (claims.length === 0) continue;
		const sent = await sendClaimed(context, {
			claims,
			kind: "doorAlert",
			payload: {
				...copy(names),
				tag: claims.map((claim) => claim.key).join(","),
			},
		});
		if (sent.isErr()) failure = sent.error;
	}
	if (failure) refuse(failure);
}

/**
 * Every 10 minutes: one door-provider list call, one step of each lock's
 * fault machine (`lockFaults.advance`), and a message about each lock whose
 * step asks the board for something new. `opsAlerts.claim` decides that per
 * lock, with the reminder after a week unfixed and the all-clear. An alert
 * that reached nobody releases its claim, so the next poll retries it. A
 * failed read still steps the machine on the app's own attempts, then
 * reports the poll as failed.
 */
export const poll = internalAction({
	args: {},
	handler: async (context): Promise<JobResult> => {
		if (!doorProviderConfigured()) {
			// oxlint-disable-next-line eslint/no-console -- door provider not configured on this deployment: surface the skipped poll in the Convex logs
			console.log("[door-poll] door provider is not configured; skipped");
			return { skipped: true };
		}
		const provider = unwrap(doorProvider({ requireWrites: false }));
		const read = await provider.readLockStatus();
		if (read.isErr()) {
			// oxlint-disable-next-line eslint/no-console -- a failed send below would otherwise hide why the read failed
			console.warn(`[door-poll] ${doorErrorDetail(read.error)}`);
		}
		const changes = await context.runMutation(internal.lockFaults.advance, {
			locks: read.isOk() ? read.value : null,
			at: Date.now(),
		});
		await tellBoard(context, changes);
		return read.isOk() ? {} : { failed: "unreachable" };
	},
});
