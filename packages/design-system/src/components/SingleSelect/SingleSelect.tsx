import { type JSX, splitProps } from "solid-js";

import {
	type CommitProps,
	createCommitDraft,
} from "../../utils/commitDraft.ts";
import type { DistributiveOmit } from "../../utils/types.ts";
import { Select, type SelectRootProps } from "../Select/Select.tsx";

export type SingleSelectProps<
	Value extends string,
	Key = unknown,
> = DistributiveOmit<
	SelectRootProps,
	| "value"
	| "defaultValue"
	| "onValueChange"
	| "multiple"
	| "required"
	| "children"
> &
	CommitProps<Value, Key> & {
		/** The current pick, or null for the placeholder. */
		value: Value | null | undefined;
		/** Every value an option can carry: a pick is looked up here, so it
		 *  comes back typed. */
		values: readonly Value[];
		/** The record shown. A change commits a dirty pick under the key it
		 *  began on, then drops it. */
		resetKey?: Key | undefined;
		/** The `Select.Option`s. */
		children: JSX.Element;
	};

/**
 * A single-value select on the commit contract. A pick or a clear commits at
 * once: `onCommit` gets the picked value, or `null` on a clear. An unchanged
 * value is never sent, and a refused save reverts the field. The commit rules
 * live in `createCommitDraft` (`utils/commitDraft.ts`).
 *
 * @example
 * ```tsx
 * <SingleSelect label="Status" value={status()} values={STATUSES} onCommit={save}>
 *   <For each={STATUSES}>{(status) => <Select.Option value={status}>{status}</Select.Option>}</For>
 * </SingleSelect>
 * ```
 */
export function SingleSelect<Value extends string, Key = unknown>(
	props: SingleSelectProps<Value, Key>
): JSX.Element {
	const [own, rest] = splitProps(props, [
		"value",
		"values",
		"resetKey",
		"onCommit",
		"required",
		"allowClearing",
		"positioning",
		"children",
	]);
	const draft = createCommitDraft<Value | null, Value, Key>({
		committed: () => own.value ?? null,
		toDraft: (value) => value,
		fromDraft: (value) => value,
		props,
		resetKey: () => own.resetKey,
	});

	function selection(): string[] {
		const current = draft.shown();
		return current === null ? [] : [current];
	}

	return (
		<Select.Root
			{...rest}
			value={selection()}
			required={own.required === true}
			allowClearing={own.required === true ? false : own.allowClearing}
			positioning={{ sameWidth: true, ...own.positioning }}
			onValueChange={(details) => {
				if (details.value.length === 0) {
					draft.commitValue(null);
					return;
				}
				const picked = own.values.find(
					(value) => value === details.value[0]
				);
				if (picked !== undefined) {
					draft.commitValue(picked);
				}
			}}
		>
			{own.children}
		</Select.Root>
	);
}
