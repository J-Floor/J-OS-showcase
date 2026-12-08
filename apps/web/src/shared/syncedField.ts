import type { CommitResult } from "@j-os/design-system";
import type { Accessor } from "solid-js";

/** A persisted field, as a sheet's rows bind it. `value` is the record's value
 *  as the server has it; the control bound to it owns the draft, the pending
 *  display and the revert on a refusal. A create form's local field is one too. */
export type SyncedField<Value, Key = unknown> = {
	/** The record's value as the server has it. Bind it to the control's
	 *  `value`. */
	value: Accessor<Value>;
	/** Writes a committed edit. `key` is the record the edit began on (the
	 *  control's `onCommit` key); without one, the write goes to the current
	 *  record. Call only from a control's `onCommit`. Returns the write's
	 *  Result, which the control reverts on when it is an Err. */
	commit: (value: Value, key?: Key) => CommitResult;
};
