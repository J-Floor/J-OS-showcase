import type { ResultAsync } from "neverthrow";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { ClientError } from "../../../lib/call.ts";
import type { ActionOutcome } from "../../../shared/actions/shortcuts.ts";
import { useConfirm, type ConfirmOptions } from "../../../shared/confirm.tsx";

import { settleRosterAction } from "./RosterActionError.tsx";
import type { ShortcutScope } from "./shortcuts.ts";

/** Runs one triage decision over checked rows; see `useTriageBatch`. */
type TriageBatch = (
	rows: readonly { _id: Id<"people"> }[],
	act: (ids: Id<"people">[]) => ResultAsync<unknown, ClientError>,
	prompt?: ConfirmOptions
) => Promise<ActionOutcome>;

/**
 * A roster action's `runBatch`: asks `prompt` once for all the rows when
 * there is one, then sends every row in one batch call (`act`), which the
 * backend applies all or none. A failure shows in `scope`'s roster and
 * settles refused; a declined prompt settles nothing.
 */
export function useTriageBatch(scope: ShortcutScope): TriageBatch {
	const confirm = useConfirm();
	return async (rows, act, prompt) => {
		if (prompt !== undefined && !(await confirm(prompt))) return;
		return settleRosterAction(
			scope,
			undefined,
			act(rows.map((row) => row._id))
		);
	};
}
