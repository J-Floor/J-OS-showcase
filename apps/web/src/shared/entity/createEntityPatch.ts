import { useSaveTracker } from "@j-os/design-system";
import type { Result } from "neverthrow";
import type { Accessor } from "solid-js";

import { call, type ClientError } from "../../lib/call.ts";
import {
	type ActionErrorState,
	createActionError,
	scopeOfFields,
} from "../createActionError.ts";
import { reportFirstSave } from "../reportSave.ts";

const SAVE_FAILED = "Could not save that change.";

type AttemptCallback = (result: Result<unknown, ClientError>) => void;

/** A field-by-field sheet editor's save: each change is written at once,
 *  reported to the sheet's save status (tracker), and its refusal shows
 *  under the fields for the row it was made for; once the sheet has
 *  closed, it toasts instead (reportSave). `patch` resolves with the first
 *  attempt's Result, so a control can revert on a refusal. The sheet's
 *  error area comes back with `patch`, so a row with its own write
 *  (`trackResult`) can report into the same area. */
export function createEntityPatch<
	Patch extends object,
	Key extends string = string,
>(options: {
	/** The row the sheet shows; a refusal belongs to it. */
	key: () => Key;
	/** Write `change` to the row `key()` named when the change was made:
	 *  the mutation call itself. */
	write: (key: Key, change: Patch) => Promise<unknown>;
	isOpen: Accessor<boolean>;
	/** The reason a failure the server did not explain reads as. */
	failedMessage?: string;
}): ActionErrorState & {
	/** `key` is the row the change was made on (a control's `onCommit` key);
	 *  without it, the row `key()` names now. `onAttempt` hears the Result of
	 *  every attempt (the first send and each Retry from the save status). The
	 *  promise resolves with the first attempt's Result. */
	patch: (
		change: Patch,
		key?: Key,
		onAttempt?: AttemptCallback
	) => Promise<Result<unknown, ClientError>>;
} {
	const tracker = useSaveTracker();
	const failedMessage = options.failedMessage ?? SAVE_FAILED;
	const failure = createActionError(options.key);
	function patch(
		change: Patch,
		key?: Key,
		onAttempt?: AttemptCallback
	): Promise<Result<unknown, ClientError>> {
		// Taken now: a Retry writes to the row the change was made on.
		const row = key ?? options.key();
		const scope = scopeOfFields(change);
		function attempt(): PromiseLike<Result<unknown, ClientError>> {
			const sent = call(options.write(row, change), failedMessage).then<
				Result<unknown, ClientError>,
				never
			>((settled) => settled);
			// The error area shows the row on screen. A refusal for another row
			// belongs to that row, so it reaches only the save tracker.
			const result: PromiseLike<Result<unknown, ClientError>> =
				row === options.key() ? failure.trackResult(sent, scope) : sent;
			void result.then((settled) => {
				onAttempt?.(settled);
			});
			return result;
		}
		return reportFirstSave(tracker?.track(scope), attempt, options.isOpen);
	}
	return { ...failure, patch };
}
