import { err, ok, ResultAsync, type Result } from "neverthrow";

import { internal } from "../_generated/api";
import type { ActionCtx } from "../_generated/server";
import type { NotifyError } from "../lib/errors/notify.ts";
import type { AlertDecision } from "../opsAlerts.ts";

import { notifyNow } from "./notify.ts";
import type { KindName, PayloadOf } from "./registry.ts";

/**
 * Tell the board about an ops fault only when `opsAlerts.claim` says so, and
 * undo the claim when the message reached nobody, so the next run retries. A
 * failed all-clear is NOT retried: its fingerprint is already "", so the next
 * run reads `silent`. Accepted loss: the fault alert already told the board.
 * `Err` when the notification itself failed, after the claim is given back.
 */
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
	const decision = await context.runMutation(internal.opsAlerts.claim, {
		key,
		fingerprint,
	});
	if (decision === "silent") return ok(decision);
	async function releaseClaim() {
		if (decision === "resolved") return;
		await context.runMutation(internal.opsAlerts.release, {
			key,
			fingerprint,
		});
	}
	const result = await ResultAsync.fromThrowable(
		async () => notifyNow(context, kind, payloadFor(decision)),
		(error) => error
	)();
	if (result.isErr()) {
		await releaseClaim();
		// oxlint-disable-next-line eslint/no-console -- the operator reads why an ops alert did not go out in the Convex logs
		console.error(`[alert] ${key} not sent`, result.error);
		return err({ type: "AlertNotSent" });
	}
	if (result.value.delivered === 0 && result.value.failed > 0)
		await releaseClaim();
	return ok(decision);
}
