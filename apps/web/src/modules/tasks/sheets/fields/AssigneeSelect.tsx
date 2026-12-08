import {
	MultiSelect,
	type CommitResult,
	type SelectRootProps,
} from "@j-os/design-system";
import type { JSX } from "solid-js";

import type { Id } from "../../../../../convex/_generated/dataModel";
import { PersonOptions } from "../../../../shared/components/PersonOptions.tsx";
import type { Person } from "../../data/tasksData.tsx";

/** The task's assignees. A pick edits the picks; the set commits once, when
 *  the list closes, if it changed. Escape reverts the picks. A refused save
 *  reverts the field. */
export function AssigneeSelect<Key = unknown>(
	props: Pick<SelectRootProps, "label"> & {
		people: Person[];
		value: Id<"people">[];
		/** The record shown; the picks commit to the record they began on. */
		resetKey?: Key | undefined;
		onCommit: (
			value: readonly Id<"people">[],
			key: Key | undefined
		) => CommitResult;
	}
): JSX.Element {
	return (
		<MultiSelect
			label={props.label}
			labelHidden
			placeholder="Add assignees…"
			value={props.value}
			values={props.people.map((person) => person._id)}
			resetKey={props.resetKey}
			onCommit={props.onCommit}
		>
			<PersonOptions people={props.people} />
		</MultiSelect>
	);
}
