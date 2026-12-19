import { err, ok, ResultAsync, type Result } from "neverthrow";

import { internal } from "../_generated/api";
import type { ActionCtx } from "../_generated/server";
import { errorMessage } from "../lib/errors/caught.ts";
import type { NotifyError } from "../lib/errors/notify.ts";
import type { AlertDecision } from "../opsAlerts.ts";

import { notifyNow } from "./notify.ts";
import type { KindName, PayloadOf } from "./registry.ts";

type Fault = { key: string; fingerprint: string };

/** A claim the board should hear about. */
export type NewsClaim = Fault & {
	decision: Exclude<AlertDecision, "silent">;
};

/** One fault's claim and what `opsAlerts.claim` decided about it. */
export type ClaimedAlert = (Fault & { decision: "silent" }) | NewsClaim;

/** Asks `opsAlerts.claim` whether the board should hear about this fault. */
export async function claimAlert(
	context: ActionCtx,
	{ key, fingerprint }: Fault
): Promise<ClaimedAlert> {
	const decision = await context.runMutation(internal.opsAlerts.claim, {
		key,
		fingerprint,
	});
	return { key, fingerprint, decision };
}

/**
 * Send one message that covers `claims`, and undo them when it reached
 * nobody, so the next run retries. A failed all-clear is NOT retried: its
 * fingerprint is already "", so the next run reads `silent`. Accepted loss:
 * the fault alert already told the board. `Err` when the notification itself
 * failed, after the claims are given back. A claim that cannot be given back
 * does not stop the others; it is logged.
 */
export async function sendClaimed<Kind extends KindName>(
	context: ActionCtx,
	message: { claims: NewsClaim[]; kind: Kind; payload: PayloadOf<Kind> }
): Promise<Result<void, NotifyError>> {
	const { claims, kind, payload } = message;
	async function releaseClaims() {
		for (const { key, fingerprint, decision } of claims) {
			if (decision === "resolved") continue;
			const released = await ResultAsync.fromPromise(
				context.runMutation(internal.opsAlerts.release, {
					key,
					fingerprint,
				}),
				errorMessage
			);
			if (released.isErr())
				// oxlint-disable-next-line eslint/no-console -- an unreleased claim keeps the alert quiet until its week is up, so the operator needs the reason in the Convex logs
				console.error(`[alert] ${key} not released: ${released.error}`);
		}
	}
	const result = await ResultAsync.fromThrowable(
		async () => notifyNow(context, kind, payload),
		(error) => error
	)();
	if (result.isErr()) {
		await releaseClaims();
		const keys = claims.map((claim) => claim.key).join(", ");
		// oxlint-disable-next-line eslint/no-console -- the operator reads why an ops alert did not go out in the Convex logs
		console.error(`[alert] ${keys} not sent`, result.error);
		return err({ type: "AlertNotSent" });
	}
	if (result.value.delivered === 0 && result.value.failed > 0)
		await releaseClaims();
	return ok();
}

/** Tell the board about one ops fault, only when `opsAlerts.claim` says so.
 *  Delivery and retry are `sendClaimed`'s. */
export async function alertOnChange<Kind extends KindName>(
	context: ActionCtx,
	alert: {
		key: string;
		fingerprint: string;
		kind: Kind;
		payloadFor: (
			decision: Exclude<AlertDecision, "silent">
		) => PayloadOf<Kind>;
	}
): Promise<Result<AlertDecision, NotifyError>> {
	const { key, fingerprint, kind, payloadFor } = alert;
	const claim = await claimAlert(context, { key, fingerprint });
	if (claim.decision === "silent") return ok(claim.decision);
	const sent = await sendClaimed(context, {
		claims: [claim],
		kind,
		payload: payloadFor(claim.decision),
	});
	if (sent.isErr()) return err(sent.error);
	return ok(claim.decision);
}
