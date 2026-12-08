import {
	type CommitProps,
	type SelectRootProps,
	SingleSelect,
} from "@j-os/design-system";
import { type JSX, splitProps } from "solid-js";

import type { Id } from "../../../convex/_generated/dataModel";
import type { BoardLevelPerson } from "../../../convex/lib/personViews.ts";

import { PersonOptions } from "./PersonOptions.tsx";

/**
 * Picks one person from `people` (the board level, `useBoardLevel`): a
 * project's leader, a perk's contact. The label is hidden unless
 * `labelHidden` is false, for a `PropertyRow` that already names the field.
 * A pick commits at once. With `allowClearing`, a clear commits `null`; a
 * `required` field has no clear control, whatever `allowClearing` says.
 */
export function PersonSelect<Key = unknown>(
	props: Pick<
		SelectRootProps,
		"label" | "labelHidden" | "placeholder" | "defaultOpen"
	> & {
		people: readonly Pick<
			BoardLevelPerson,
			"_id" | "firstName" | "lastName"
		>[];
		value?: Id<"people"> | null | undefined;
		/** The record shown, for a select reused across rows. */
		resetKey?: Key | undefined;
		/** Offers a clear control, which commits `null`. Off by default. */
		allowClearing?: boolean;
	} & CommitProps<Id<"people">, Key>
): JSX.Element {
	const [own, commitProps] = splitProps(props, [
		"label",
		"labelHidden",
		"placeholder",
		"defaultOpen",
		"people",
		"value",
		"resetKey",
		"allowClearing",
	]);
	return (
		<SingleSelect<Id<"people">, Key>
			label={own.label}
			labelHidden={own.labelHidden ?? true}
			value={own.value}
			values={own.people.map((person) => person._id)}
			placeholder={own.placeholder ?? "Select…"}
			defaultOpen={own.defaultOpen}
			resetKey={own.resetKey}
			allowClearing={own.allowClearing === true}
			{...commitProps}
		>
			<PersonOptions people={own.people} />
		</SingleSelect>
	);
}
