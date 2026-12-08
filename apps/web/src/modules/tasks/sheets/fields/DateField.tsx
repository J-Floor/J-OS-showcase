import {
	type CommitResult,
	DatePicker,
	type DatePickerProps,
} from "@j-os/design-system";
import type { JSX } from "solid-js";

import { isoToMs, msToIso } from "../../data/taskHelpers.ts";

/** A date that commits once a complete date is picked or cleared. `resetKey`
 *  is the record shown; a dirty draft commits to the record it began on. */
export function DateField<Key = unknown>(
	props: Pick<DatePickerProps, "label"> & {
		value?: number | null | undefined;
		resetKey?: Key | undefined;
		onCommit: (ms: number | null, key: Key | undefined) => CommitResult;
	}
): JSX.Element {
	return (
		<DatePicker
			label={props.label}
			labelHidden
			allowClearing
			value={msToIso(props.value)}
			resetKey={props.resetKey}
			onCommit={(iso, key) => props.onCommit(isoToMs(iso) ?? null, key)}
		/>
	);
}
