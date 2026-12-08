import { makeEventListener } from "@solid-primitives/event-listener";
import { type JSX, splitProps } from "solid-js";

import {
	type CommitProps,
	type CommitResult,
	createCommitDraft,
} from "../../utils/commitDraft.ts";
import { shallowArrayEquals } from "../../utils/shallowArrayEquals.ts";
import type { DistributiveOmit } from "../../utils/types.ts";
import { Select, type SelectRootProps } from "../Select/Select.tsx";

export type MultiSelectProps<
	Value extends string,
	Key = unknown,
> = DistributiveOmit<
	SelectRootProps,
	| "value"
	| "defaultValue"
	| "onValueChange"
	| "onOpenChange"
	| "multiple"
	| "required"
	| "children"
> & {
	/** The picks the field holds. */
	value: readonly Value[];
	/** Every value an option can carry: a pick is looked up here, so it comes
	 *  back typed. */
	values: readonly Value[];
	/** The record shown. A change commits the picks under the key they began
	 *  on, then drops them. */
	resetKey?: Key | undefined;
	/** Receives the whole set of picks, in pick order, once the list closes. */
	onCommit?:
		| ((value: readonly Value[], key: Key | undefined) => CommitResult)
		| undefined;
	/** The `Select.Option`s. */
	children: JSX.Element;
};

/**
 * A multi-value select on the commit contract. Each pick edits the draft; the
 * whole set commits once, when the list closes, if it changed. Escape reverts
 * the picks and closes the list with no commit. A refused save reverts the
 * field. The commit rules live in `createCommitDraft` (`utils/commitDraft.ts`).
 *
 * @example
 * ```tsx
 * <MultiSelect label="Assignees" value={assignees()} values={PEOPLE} onCommit={save}>
 *   <For each={PEOPLE}>{(person) => <Select.Option value={person}>{person}</Select.Option>}</For>
 * </MultiSelect>
 * ```
 */
export function MultiSelect<Value extends string, Key = unknown>(
	props: MultiSelectProps<Value, Key>
): JSX.Element {
	const [own, rest] = splitProps(props, [
		"value",
		"values",
		"resetKey",
		"onCommit",
		"positioning",
		"children",
	]);
	const commitProps: CommitProps<readonly Value[], Key> = {
		required: true,
		onCommit: (value, key) => props.onCommit?.(value, key),
	};
	const draft = createCommitDraft<Value[], readonly Value[], Key>({
		committed: () => own.value,
		toDraft: (value) => [...(value ?? [])],
		fromDraft: (picks) => picks,
		props: commitProps,
		resetKey: () => own.resetKey,
		equals: shallowArrayEquals,
	});

	// zag closes the list on Escape and reports that as a closed list, which
	// commits. A capture listener on mount runs before zag's own listener, so
	// the picks are reverted first and the close finds nothing to send.
	makeEventListener(
		document,
		"keydown",
		(event) => {
			if (event.key === "Escape" && draft.isDirty()) draft.revert();
		},
		true
	);

	/** The picks, typed from the options' values and kept in pick order. */
	function picksOf(picks: readonly string[]): Value[] {
		return picks.flatMap((pick) =>
			own.values.filter((value) => value === pick)
		);
	}

	return (
		<Select.Root
			{...rest}
			multiple
			value={draft.shown()}
			positioning={{ sameWidth: true, ...own.positioning }}
			onValueChange={(details) => {
				draft.edit(picksOf(details.value));
			}}
			onOpenChange={(details) => {
				if (!details.open) draft.commit();
			}}
		>
			{own.children}
		</Select.Root>
	);
}
