import type { TrackedField } from "@j-os/design-system";
import type { Result } from "neverthrow";

import type { ClientError } from "../lib/call.ts";

import { toaster } from "./toaster.ts";

/** One field's write: the mutation's Result, or nothing when there is no
 *  row to write to yet (a create form). */
type SaveWrite = () => PromiseLike<Result<unknown, ClientError>> | undefined;

/**
 * Sends one field's write and tells its sheet's save tracker (`field`):
 * pending while in flight, then saved or failed, Retry sending the same
 * write again. A write that sends nothing withdraws the field. A failure
 * once `isShown()` is false (the sheet closed) toasts, since the sheet that
 * would show it is gone.
 */
export function reportSave(
	field: TrackedField | undefined,
	write: SaveWrite,
	isShown: () => boolean
): void {
	const sent = write();
	if (!sent) {
		field?.clear();
		return;
	}
	field?.pending();
	const outcome = Promise.resolve(sent).then((result) => {
		if (result.isOk()) return null;
		if (!isShown()) {
			toaster.create({ type: "error", title: result.error.message });
		}
		return result.error;
	});
	// The tracker hears a failure as a rejection.
	const failed = outcome.then((error) =>
		error === null
			? null
			: // oxlint-disable-next-line eslint/no-restricted-properties -- the field tracker's contract: a failed save is a rejected promise
				Promise.reject(new Error(error.message))
	);
	// Marks the rejection handled: the tracker handles it too, but a tracker
	// that does not must not leave it dangling.
	void failed.catch(() => null);
	field?.settle(failed, () => {
		reportSave(field, write, isShown);
	});
}

/**
 * `reportSave` for a control that needs its own save's Result: the first send
 * reuses the attempt made here, and each Retry makes a new one. Returns the
 * first attempt's Result, so the control reverts on a refusal while the sheet's
 * save status still follows every attempt.
 */
export function reportFirstSave(
	field: TrackedField | undefined,
	attempt: () => PromiseLike<Result<unknown, ClientError>>,
	isShown: () => boolean
): Promise<Result<unknown, ClientError>> {
	const first = attempt();
	let unsent: PromiseLike<Result<unknown, ClientError>> | undefined = first;
	reportSave(
		field,
		() => {
			const sent = unsent ?? attempt();
			unsent = undefined;
			return sent;
		},
		isShown
	);
	return Promise.resolve(first);
}
