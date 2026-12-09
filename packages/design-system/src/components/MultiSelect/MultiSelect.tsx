import { makeEventListener } from "@solid-primitives/event-listener";
import { type JSX, createSignal, splitProps, untrack } from "solid-js";

import {
	type CommitProps,
	type CommitResult,
	createCommitDraft,
} from "../../utils/commitDraft.ts";
import { shallowArrayEquals } from "../../utils/shallowArrayEquals.ts";
import type { DistributiveOmit } from "../../utils/types.ts";
import { Select, type SelectRootProps } from "../Select/Select.tsx";

/** The open list, as Select renders it: the element a Tab starts from. */
const LIST_SELECTOR = '[data-scope="select"][data-part="content"]';
const FIELD_SELECTOR = "a[href], button, input, select, textarea, [tabindex]";

/** The field before (`isBackward`) or after the trigger, in document order and
 *  outside every open list. */
function neighbourField(
	trigger: HTMLElement,
	isBackward: boolean
): HTMLElement | undefined {
	const fields = [
		...document.querySelectorAll<HTMLElement>(FIELD_SELECTOR),
	].filter(
		(element) =>
			element.tabIndex >= 0 &&
			!element.matches(":disabled") &&
			element.closest(LIST_SELECTOR) === null
	);
	const index = fields.indexOf(trigger);
	if (index === -1) return undefined;
	return fields[isBackward ? index - 1 : index + 1];
}

/** Tab out of an open list. zag's own Tab handling would block the key, so
 *  the key is taken here: the picks commit and the list closes. zag then
 *  hands focus back to the trigger a frame later, and that hand-back is where
 *  focus moves on to the field beside the trigger. Does nothing when no
 *  trigger belongs to the list. */
function leaveByTab(
	event: KeyboardEvent,
	handlers: { commit: () => void; close: () => void }
): void {
	const content =
		event.target instanceof Element
			? event.target.closest<HTMLElement>(LIST_SELECTOR)
			: null;
	const trigger =
		content === null
			? null
			: document.querySelector<HTMLElement>(
					`[aria-controls="${content.id}"]`
				);
	if (trigger === null) return;
	event.preventDefault();
	event.stopPropagation();
	handlers.commit();
	const next = neighbourField(trigger, event.shiftKey);
	if (next !== undefined) {
		trigger.addEventListener(
			"focus",
			() => {
				next.focus();
			},
			{ once: true }
		);
	}
	handlers.close();
}

export type MultiSelectProps<
	Value extends string,
	Key = unknown,
> = DistributiveOmit<
	SelectRootProps,
	| "value"
	| "defaultValue"
	| "onValueChange"
	| "open"
	| "defaultOpen"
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

	// The list is controlled so Tab can close it: zag blocks Tab inside its
	// list, so the list closes and the picks commit before zag sees the key.
	const [isOpen, setOpen] = createSignal(false);

	// zag closes the list on Escape and reports that as a closed list, which
	// commits. A capture listener on mount runs before zag's own listener, so
	// the picks are reverted first and the close finds nothing to send.
	makeEventListener(
		document,
		"keydown",
		(event) => {
			if (event.key === "Escape" && draft.isDirty()) draft.revert();
			if (event.key !== "Tab" || !untrack(isOpen)) return;
			leaveByTab(event, {
				commit: () => {
					draft.commit();
				},
				close: () => {
					setOpen(false);
				},
			});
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
			open={isOpen()}
			onOpenChange={(details) => {
				setOpen(details.open);
				if (!details.open) draft.commit();
			}}
		>
			{own.children}
		</Select.Root>
	);
}
