import { Combobox } from "@j-os/design-system";
import { For, type JSX } from "solid-js";

import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { displayName } from "../../../convex/lib/names.ts";

type RosterPerson = Pick<Doc<"people">, "_id" | "firstName" | "lastName">;

/** Picks one person out of everyone in the app, by typing: a list of hundreds.
 *  `people` is undefined while it loads. */
export function RosterPicker(props: {
	label: string;
	labelHidden?: boolean;
	placeholder: string;
	people: readonly RosterPerson[] | undefined;
	value: Id<"people"> | undefined;
	onPick: (id: Id<"people"> | undefined) => void;
}): JSX.Element {
	return (
		<Combobox.Root
			label={props.label}
			labelHidden={props.labelHidden === true}
			virtualize
			placeholder={props.placeholder}
			allowClearing
			value={props.value === undefined ? [] : [props.value]}
			onValueChange={(details) => {
				props.onPick(details.value[0] as Id<"people"> | undefined);
			}}
		>
			<For each={props.people ?? []}>
				{(person) => (
					<Combobox.Option
						value={person._id}
						label={displayName(person)}
					>
						{displayName(person)}
					</Combobox.Option>
				)}
			</For>
			<Combobox.Empty>
				{props.people === undefined
					? "Loading people…"
					: "No one matches"}
			</Combobox.Empty>
		</Combobox.Root>
	);
}
