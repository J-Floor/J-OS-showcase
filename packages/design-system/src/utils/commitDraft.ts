import type { Result } from "neverthrow";
import {
	type Accessor,
	createEffect,
	createMemo,
	createSignal,
	on,
	onCleanup,
	untrack,
} from "solid-js";

import {
	type CommitContext,
	type CommitEffect,
	type CommitEvent,
	type CommitProblem,
	type CommitState,
	editOf,
	NOT_A_VALUE,
	problemOf,
	transition,
} from "./commitMachine.ts";

export { type CommitProblem, NOT_A_VALUE };

/** What `onCommit` may hand back: the save's Result, or nothing. An Err, sync
 *  or not, reverts the field. Return an Ok only from the real mutation's
 *  promise: a synchronous Ok releases the pending value before the prop
 *  catches up, so the old value flashes back. */
export type CommitResult =
	| PromiseLike<Result<unknown, { message: string }>>
	| Result<unknown, { message: string }>
	| undefined
	// oxlint-disable-next-line typescript/no-invalid-void-type -- a consumer's onCommit often returns nothing
	| void;

/** The commit props of every value control. A required control never
 *  commits null, and its `onCommit` type says so. `key` is the record the
 *  edit began on (the `resetKey` at the first keystroke), or `undefined`
 *  when the control has no `resetKey`. */
export type CommitProps<Value, Key = unknown> =
	| {
			required: true;
			onCommit?:
				| ((value: Value, key: Key | undefined) => CommitResult)
				| undefined;
	  }
	| {
			required?: false | undefined;
			onCommit?:
				| ((value: Value | null, key: Key | undefined) => CommitResult)
				| undefined;
	  };

/** Marks a control whose draft is dirty: an overlay's Escape leaves it to
 *  the field, which reverts. */
export const DIRTY_DRAFT_ATTRIBUTE = "data-draft-dirty";

/** The attribute that marks a dirty control, for a spread onto its element. */
export function dirtyDraftAttribute(
	isDirty: boolean
): Record<string, string | undefined> {
	return { [DIRTY_DRAFT_ATTRIBUTE]: isDirty ? "" : undefined };
}

/** True when an Escape on `target` belongs to a field with a dirty draft. */
export function holdsDirtyDraft(target: EventTarget | null): boolean {
	return (
		target instanceof Element &&
		target.closest(`[${DIRTY_DRAFT_ATTRIBUTE}]`) !== null
	);
}

/** The drafts that are dirty right now, across every control. The one
 *  `beforeunload` listener is present only while this set is not empty. */
const dirtyDrafts = new Set<object>();

/** Asks the browser's unsaved-changes question while any draft is dirty. */
function onBeforeUnload(event: BeforeUnloadEvent): void {
	event.preventDefault();
	// tsgolint-disable-next-line no-deprecated -- older browsers still read returnValue to show the prompt
	event.returnValue = "";
}

/** Registers a control's draft as dirty or clean. `token` is any object that
 *  is unique to the control. */
function setDraftDirty(token: object, isDirty: boolean): void {
	if (isDirty) {
		if (dirtyDrafts.size === 0) {
			window.addEventListener("beforeunload", onBeforeUnload);
		}
		dirtyDrafts.add(token);
		return;
	}
	dirtyDrafts.delete(token);
	if (dirtyDrafts.size === 0) {
		window.removeEventListener("beforeunload", onBeforeUnload);
	}
}

/** Calls `onCommit`; a required control never passes it null. */
function commitTo<Value, Key>(
	props: CommitProps<Value, Key>,
	value: Value | null,
	key: Key | undefined
): CommitResult {
	if (props.required === true) {
		return value === null ? undefined : props.onCommit?.(value, key);
	}
	return props.onCommit?.(value, key);
}

type CommitDraftOptions<Draft, Value, Key = unknown> = {
	/** The persisted value: the control's `value` prop. */
	committed: () => Value | null;
	/** What the control shows for a committed value. */
	toDraft: (value: Value | null) => Draft;
	/** The value a draft commits, or NOT_A_VALUE. */
	fromDraft: (draft: Draft) => Value | null | typeof NOT_A_VALUE;
	/** The control's whole props (not a split piece), read when a commit
	 *  is sent. */
	props: CommitProps<Value, Key>;
	/** The record the control shows. A change commits a dirty draft under
	 *  the key it began on, then drops the draft. */
	resetKey?: () => Key | undefined;
	/** Value equality; `Object.is` by default. */
	equals?: (left: Value, right: Value) => boolean;
};

export type CommitDraft<Draft, Value> = {
	/** The draft being typed, else the pending value, else the prop. */
	shown: Accessor<Draft>;
	isDirty: Accessor<boolean>;
	problem: Accessor<CommitProblem>;
	/** A keystroke, a segment, a scrub tick: changes the draft only. */
	edit: (draft: Draft) => void;
	/** Blur or Enter: commits the draft, when it is dirty. */
	commit: () => void;
	/** A discrete action (pick, clear, step): commits this value now. */
	commitValue: (value: Value | null) => void;
	/** Escape: drops the draft. */
	revert: () => void;
};

/** Runs `onCommittedChange` when the persisted value changes, and
 *  `onKeyChange` when the `resetKey` changes (when there is one). The inputs
 *  are memos, so an equal re-notify runs nothing. */
function followProps(
	inputs: {
		committed: Accessor<unknown>;
		key: Accessor<unknown> | undefined;
	},
	onCommittedChange: () => void,
	onKeyChange: () => void
): void {
	createEffect(on(inputs.committed, onCommittedChange, { defer: true }));
	if (inputs.key !== undefined) {
		createEffect(on(inputs.key, onKeyChange, { defer: true }));
	}
}

/** The draft a control shows: the edit's draft, else the in-flight value
 *  while a save is pending, else the committed value. */
function shownDraft<Draft, Value, Key>(
	current: CommitState<Draft, Value, Key>,
	committed: Value | null,
	toDraft: (value: Value | null) => Draft
): Draft {
	const edit = editOf(current);
	if (edit !== undefined) return edit.draft;
	return toDraft(current.kind === "saving" ? current.value : committed);
}

/** Value equality that treats null as its own value. */
function sameValue<Value>(
	isEqual: (left: Value, right: Value) => boolean,
	left: Value | null,
	right: Value | null
): boolean {
	if (left === null || right === null) return left === right;
	return isEqual(left, right);
}

/** Calls `commitOnLeave` when the page is hidden or unloaded, and removes
 *  both listeners with the owner. A clean control has nothing to commit, so
 *  the call is a no-op then. */
function onPageLeave<Draft, Value, Key>(
	dispatch: (event: CommitEvent<Draft, Value, Key>) => void,
	currentKey: () => Key | undefined
): void {
	function commitOnLeave(): void {
		dispatch({ type: "commitEdit", key: currentKey() });
	}
	function commitWhenHidden(): void {
		if (document.visibilityState === "hidden") commitOnLeave();
	}
	document.addEventListener("visibilitychange", commitWhenHidden);
	window.addEventListener("pagehide", commitOnLeave);
	onCleanup(() => {
		document.removeEventListener("visibilitychange", commitWhenHidden);
		window.removeEventListener("pagehide", commitOnLeave);
	});
}

/**
 * The draft and commit rules of a value control. An edit changes the draft
 * only; a commit sends it once, and only when it differs from the committed
 * value. The committed value shows until the prop changes, and a refused save
 * reverts to the prop. A dirty draft is never lost: a `resetKey` change or an
 * unmount commits it under the key it began on, and against the value the
 * edit began on.
 *
 * The rules live in `transition` (commitMachine.ts). This wrapper turns DOM
 * and prop changes into events, runs the effects, and derives the accessors
 * from the state.
 */
// oxlint-disable-next-line eslint/max-lines-per-function -- the wrapper wires props, keys, effects and the page leave of one control, which share one owner
export function createCommitDraft<Draft, Value, Key = unknown>(
	options: CommitDraftOptions<Draft, Value, Key>
): CommitDraft<Draft, Value> {
	const isEqual = options.equals ?? Object.is;
	function isSame(left: Value | null, right: Value | null): boolean {
		return sameValue(isEqual, left, right);
	}
	// Memos: an equal re-notify of the prop or the key changes nothing.
	const committed = createMemo(() => options.committed(), undefined, {
		equals: isSame,
	});
	const key = createMemo(() => options.resetKey?.());
	const [state, setState] = createSignal<CommitState<Draft, Value, Key>>({
		kind: "clean",
		attempt: 0,
	});

	function context(): CommitContext<Draft, Value> {
		return untrack(() => ({
			committed: committed(),
			fromDraft: options.fromDraft,
			isSame,
			required: options.props.required === true,
		}));
	}

	/** Runs one effect. Its settle comes back as an event, tagged with the
	 *  attempt, so the machine ignores a stale one. */
	function run(effect: CommitEffect<Value, Key>): Promise<void> {
		const { attempt } = effect;
		return Promise.resolve(
			commitTo(options.props, effect.value, effect.key)
		).then(
			(outcome) => {
				if (outcome === undefined) return;
				dispatch({
					type: outcome.isErr() ? "saveErr" : "saveOk",
					attempt,
				});
			},
			() => {
				dispatch({ type: "saveErr", attempt });
			}
		);
	}

	function dispatch(event: CommitEvent<Draft, Value, Key>): void {
		const result = transition(untrack(state), event, context());
		setState(result.state);
		setDraftDirty(dispatch, editOf(result.state) !== undefined);
		for (const effect of result.effects) void run(effect);
	}

	// The record the control shows. It moves when a key change is applied.
	let shownKey: Key | undefined = untrack(key);
	function currentKey(): Key | undefined {
		return shownKey;
	}
	function applyKeyChange(): void {
		shownKey = untrack(key);
		dispatch({ type: "keyChange", key: shownKey });
	}

	// Prop changes reach the machine a microtask late, in the order they
	// happened. A segmented field's zag reports a keystroke a microtask late
	// too; a report queued in the same tick as a row switch runs first, so it
	// lands on the row it was typed on.
	let isDisposed = false;
	function later(run: () => void): void {
		queueMicrotask(() => {
			if (!isDisposed) run();
		});
	}

	followProps(
		{ committed, key: options.resetKey === undefined ? undefined : key },
		() => {
			later(() => {
				dispatch({ type: "remoteChange" });
			});
		},
		() => {
			later(applyKeyChange);
		}
	);
	onCleanup(() => {
		isDisposed = true;
		dispatch({ type: "unmount", key: currentKey() });
	});
	onPageLeave(dispatch, currentKey);
	return {
		shown: () => shownDraft(state(), committed(), options.toDraft),
		isDirty: () => editOf(state()) !== undefined,
		problem: () => problemOf(state()),
		edit: (draft) => {
			dispatch({ type: "input", draft, key: currentKey() });
		},
		commit: () => {
			dispatch({ type: "commitEdit", key: currentKey() });
		},
		commitValue: (value) => {
			dispatch({ type: "action", value, key: currentKey() });
		},
		revert: () => {
			dispatch({ type: "escape" });
		},
	};
}
