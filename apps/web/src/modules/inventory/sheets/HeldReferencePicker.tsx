import { type JSX, Show } from "solid-js";

import { OptionSelect } from "../../../shared/components/OptionSelect.tsx";
import { heldNameOf } from "../../../shared/entity/cardEntry.ts";
import type { SyncedField } from "../../../shared/syncedField.ts";

/** A reference to another record: an item's type, a type's category. */
type ReferenceOption<Id extends string> = { value: Id; label: string };

/** A reference picked from its roster, without its row. Read-only (a card), it is the name as text: the
 *  roster's label while the roster holds it, else the name a held record carries. Locked on a saved row
 *  with the edit toggle off, it shows the locked label. Clearing is refused: the reference is always set. */
export function HeldReferencePicker<Id extends string, Key = unknown>(props: {
	value: SyncedField<Id | null, Key>;
	label: string;
	placeholder: string;
	options: readonly ReferenceOption<Id>[];
	resetKey?: Key | undefined;
	/** The name shown in place of the picker while locked. */
	lockedLabel?: string | undefined;
	/** Each id a held record shows, mapped to its name: shown when the roster does not hold the reference. */
	names: Readonly<Record<string, string>>;
	locked: boolean;
	readOnly: boolean;
}): JSX.Element {
	/** The reference's text in a read-only card: its roster label, else the name the record carries, else a dash. */
	function readTextOf(): string {
		const id = props.value.value();
		const option = props.options.find(
			(candidate) => candidate.value === id
		);
		return option?.label ?? heldNameOf(props.names, id) ?? "—";
	}
	return (
		<Show
			when={!props.readOnly && !props.locked}
			fallback={
				<span>{props.readOnly ? readTextOf() : props.lockedLabel}</span>
			}
		>
			<OptionSelect<Id, Key>
				label={props.label}
				labelHidden
				placeholder={props.placeholder}
				options={props.options}
				value={props.value.value()}
				resetKey={props.resetKey}
				required
				onCommit={(value, key) => props.value.commit(value, key)}
			/>
		</Show>
	);
}
