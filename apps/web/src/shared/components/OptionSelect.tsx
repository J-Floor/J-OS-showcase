import { type CommitProps, SingleSelect } from "@j-os/design-system";
import { type JSX, splitProps } from "solid-js";

import { LabelledOptions } from "./LabelledOptions.tsx";

/**
 * A single-value select over a fixed set of labelled options, on the commit
 * contract of `SingleSelect`. `value` is the current pick, or none for the
 * placeholder. A pick commits at once; picking the current one again commits
 * nothing. With `allowClearing`, a clear commits `null`; a `required` select
 * has no clear control, whatever `allowClearing` says.
 */
export function OptionSelect<Value extends string, Key = unknown>(
	props: {
		label: string;
		/** The label is for screen readers only: a property row names it. */
		labelHidden?: boolean;
		placeholder?: string;
		options: readonly { value: Value; label: string }[];
		value: Value | null | undefined;
		/** The record shown, for a select reused across rows. */
		resetKey?: Key | undefined;
		/** Offers a clear control, which commits `null`. Off by default: a
		 *  field that must name a value (or a field that is not clearable)
		 *  leaves it off. */
		allowClearing?: boolean;
	} & CommitProps<Value, Key>
): JSX.Element {
	const [own, commitProps] = splitProps(props, [
		"label",
		"labelHidden",
		"placeholder",
		"options",
		"value",
		"resetKey",
		"allowClearing",
	]);
	return (
		<SingleSelect<Value, Key>
			label={own.label}
			labelHidden={own.labelHidden}
			placeholder={own.placeholder}
			values={own.options.map((option) => option.value)}
			value={own.value}
			resetKey={own.resetKey}
			allowClearing={own.allowClearing === true}
			{...commitProps}
		>
			<LabelledOptions options={own.options} />
		</SingleSelect>
	);
}
