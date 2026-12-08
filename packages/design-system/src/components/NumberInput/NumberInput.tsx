import {
	NumberInput as ArkNumberInput,
	type NumberInputRootProps,
	type NumberInputInputProps,
} from "@ark-ui/solid/number-input";
import { invariant } from "@j-os/result";
import { makeEventListener } from "@solid-primitives/event-listener";
import {
	type JSX,
	Show,
	createMemo,
	mergeProps,
	onMount,
	splitProps,
} from "solid-js";

import { ICONS } from "../../icons.ts";
import {
	type CommitProps,
	NOT_A_VALUE,
	createCommitDraft,
	dirtyDraftAttribute,
} from "../../utils/commitDraft.ts";
import { problemErrorText } from "../../utils/commitProblem.ts";
import { type PropsWithDisabling } from "../../utils/disablingProps.ts";
import { FieldClearButton } from "../../utils/FieldClearButton.tsx";
import {
	createFieldControl,
	splitMakeFieldProps,
} from "../../utils/makeFieldProps.ts";
import { splitArkProps } from "../../utils/splitArkProps.ts";
import type { MakeFieldOwnProps } from "../../utils/types.ts";
import { Icon, type IconProps } from "../Icon/Icon.tsx";
import { IconButton } from "../IconButton/IconButton.tsx";
import { MakeField, type MakeFieldProps } from "../MakeField/MakeField.tsx";

import styles from "./NumberInput.module.scss";

/** The props that belong on the `<input>`, not the Ark root's `<div>`: zag's
 *  number-input has no placeholder, and focus events do not bubble. */
const INPUT_KEYS = [
	"placeholder",
	"autofocus",
	"onFocus",
	"onBlur",
	"onKeyDown",
	"onKeyUp",
] as const satisfies readonly (keyof NumberInputInputProps)[];

type InputKey = (typeof INPUT_KEYS)[number];

export type NumberInputProps<Key = unknown> = PropsWithDisabling<
	Omit<MakeFieldOwnProps, "required"> &
		Omit<NumberInputRootProps, "min" | "max" | "onValueCommit" | InputKey> &
		Pick<NumberInputInputProps, InputKey> & {
			/** Material Symbols ligature rendered before the input. */
			leadingIconName?: IconProps["children"] | undefined;
			/** Hide the scrubber + increment/decrement control, allowing typing only. */
			onlyAllowTyping?: boolean | undefined;
			/** Show a button that clears the input's value while it is non-empty. */
			allowClearing?: boolean | undefined;
			/** Minimum value; a string is parsed to a number (throws on NaN). */
			min?: string | number | undefined;
			/** Maximum value; a string is parsed to a number (throws on NaN). */
			max?: string | number | undefined;
			/** Ref forwarded to the underlying input element. */
			ref?: NumberInputInputProps["ref"];
			/**
			 * Changing this drops the typed text and the commit baseline, so the box
			 * shows the `value` prop again, even when the number is equal. Pass the
			 * record's id when one box is reused for another record.
			 */
			resetKey?: Key;
		} & CommitProps<number, Key>
>;

const NUMBER_PROBLEMS = { required: "Required.", invalid: "Enter a number." };

/** Parse a string min/max into a number; throw (matching EmboUI) on NaN. */
function parseBound(
	bound: string | number | undefined,
	name: "min" | "max"
): number | undefined {
	if (bound === undefined || typeof bound === "number") {
		return bound;
	}
	const parsed = parseFloat(bound);
	invariant(
		!isNaN(parsed),
		`NumberInput: Invalid ${name} value "${bound}". Expected a numeric string.`
	);
	return parsed;
}

/** The committed value for a text: `null` when empty, `NOT_A_VALUE` when the
 *  text is not a number. */
function committedValue(text: string): number | null | typeof NOT_A_VALUE {
	if (text.trim() === "") {
		return null;
	}
	const parsed = Number(text);
	return Number.isFinite(parsed) ? parsed : NOT_A_VALUE;
}

type ValueChangeDetails = Parameters<
	NonNullable<NumberInputRootProps["onValueChange"]>
>[0];
type ValueCommitDetails = Parameters<
	NonNullable<NumberInputRootProps["onValueCommit"]>
>[0];

/** Whether `value` is at the min or max, where a step press has nowhere to go. */
function isAtBound<Key>(props: NumberInputProps<Key>, value: number): boolean {
	const min = parseBound(props.min, "min");
	const max = parseBound(props.max, "max");
	return (
		(min !== undefined && value <= min) ||
		(max !== undefined && value >= max)
	);
}

/**
 * The box's draft, on `createCommitDraft`. The draft is the text being typed;
 * the commit rules (once per edit, only on a change, a refused save reverts,
 * a dirty draft survives a `resetKey` change or an unmount) live there. This
 * wires zag's events to the draft: typing edits it, blur, Enter, a step or a
 * scrubber release commit it, and a clear press commits null.
 */
function createNumberDraft<Key>(props: NumberInputProps<Key>) {
	/** The text the user typed last, from the input's own events. */
	let typedText = "";
	const draft = createCommitDraft<string, number, Key>({
		committed: () => {
			const value = committedValue(
				props.value ?? props.defaultValue ?? ""
			);
			return value === NOT_A_VALUE ? null : value;
		},
		toDraft: (value) => (value === null ? "" : String(value)),
		fromDraft: committedValue,
		props,
		resetKey: () => props.resetKey,
	});

	/** A step press is in progress (no release follows a press to a bound). */
	let isStepPressing = false;
	/** zag reports text it cannot parse (a lone "-") as an empty value, so the
	 *  text the user typed is read for it: a non-number must stay a draft. */
	function textOf(value: string): string {
		return value === "" ? typedText : value;
	}
	function onValueChange(details: ValueChangeDetails): void {
		draft.edit(textOf(details.value));
		// A press that reaches a bound cannot go further: that is its end.
		if (isStepPressing && isAtBound(props, details.valueAsNumber)) {
			isStepPressing = false;
			draft.commit();
		}
		props.onValueChange?.(details);
	}
	function onValueCommit(details: ValueCommitDetails): void {
		isStepPressing = false;
		// The text zag commits is the text as typed, even when zag's own value
		// has already dropped it (a non-number).
		draft.edit(textOf(details.value));
		draft.commit();
	}
	return {
		/** The text zag shows: the draft, else the committed value. */
		value: (): string => draft.shown(),
		isDirty: draft.isDirty,
		problem: draft.problem,
		onValueChange,
		onValueCommit,
		/** Commits the text as it stands: a scrubber release. */
		commitLatest: (): void => {
			draft.commit();
		},
		pressSteps: (): void => {
			isStepPressing = true;
		},
		/** A step press ends: a release, or a commit of the press's bound. */
		releaseSteps: (): void => {
			isStepPressing = false;
			draft.commit();
		},
		/** Records the text as the user types it. Capture phase, so it runs
		 *  before zag's own input listener. */
		watchTyping: (element: HTMLInputElement): void => {
			element.addEventListener(
				"input",
				() => {
					typedText = element.value;
				},
				{ capture: true }
			);
		},
		/** A clear button press commits an empty value. */
		commitEmpty: (): void => {
			draft.commitValue(null);
		},
		revert: draft.revert,
	};
}

type NumberDraft = ReturnType<typeof createNumberDraft>;

/** The props for the ark Root: the parsed bounds, the disabled state, and the
 *  draft's value handlers. */
function arkRootProps<Rest extends object, Key>(
	props: NumberInputProps<Key>,
	rest: Rest,
	disabled: () => NumberInputRootProps["disabled"],
	draft: NumberDraft
) {
	return mergeProps(rest, {
		get min() {
			return parseBound(props.min, "min");
		},
		get max() {
			return parseBound(props.max, "max");
		},
		get disabled() {
			return disabled();
		},
		get value() {
			return draft.value();
		},
		onValueChange: draft.onValueChange,
		onValueCommit: draft.onValueCommit,
	});
}

/** The scrubber's release commits the text; the step buttons' presses end at a
 *  release or at a bound. Returns the refs for the two parts. */
function boxPresses(draft: NumberDraft): {
	setScrubber: (element: HTMLElement) => void;
	setSteps: (element: HTMLElement) => void;
} {
	let scrubber: HTMLElement | undefined;
	let steps: HTMLElement | undefined;
	onPressRelease(() => scrubber, { onRelease: draft.commitLatest });
	onPressRelease(() => steps, {
		onPress: draft.pressSteps,
		onRelease: draft.releaseSteps,
	});
	return {
		setScrubber: (element) => {
			scrubber = element;
		},
		setSteps: (element) => {
			steps = element;
		},
	};
}

/** Escape on the box's own input reverts a dirty text. The overlay has
 *  already let the key through (see Sheet and Dialog). */
function revertOnEscape(event: KeyboardEvent, draft: NumberDraft): void {
	if (
		event.key === "Escape" &&
		draft.isDirty() &&
		event.target instanceof HTMLInputElement
	) {
		draft.revert();
	}
}

/**
 * A press that starts inside `part` calls `onPress`, and `onRelease` when it
 * ends, anywhere. zag ends a scrubber drag on the document, so the release is
 * read there. A touch press never focuses the input, so no blur follows.
 */
function onPressRelease(
	part: () => HTMLElement | undefined,
	handlers: { onPress?: () => void; onRelease: () => void }
): void {
	let isPressing = false;
	onMount(() => {
		makeEventListener(
			document,
			"pointerdown",
			(event) => {
				const element = part();
				isPressing =
					element !== undefined &&
					event.target instanceof Node &&
					element.contains(event.target);
				if (isPressing) {
					handlers.onPress?.();
				}
			},
			true
		);
		makeEventListener(
			document,
			"pointerup",
			() => {
				if (!isPressing) {
					return;
				}
				isPressing = false;
				handlers.onRelease();
			},
			true
		);
	});
}

/** The button that empties the box, shown while it holds a value. */
function ClearSlot(props: {
	isDisabled: MakeFieldProps["disabled"];
	draft: NumberDraft;
}): JSX.Element {
	return (
		<ArkNumberInput.Context>
			{(context) => (
				<FieldClearButton
					class={styles.clearTrigger}
					isShown={!context().empty && !props.isDisabled}
					onClear={() => {
						context().clearValue();
						props.draft.commitEmpty();
					}}
				/>
			)}
		</ArkNumberInput.Context>
	);
}

/** The decrement and increment buttons. */
function StepControls(props: {
	onRef: (element: HTMLElement) => void;
}): JSX.Element {
	return (
		<ArkNumberInput.Control class={styles.control} ref={props.onRef}>
			<ArkNumberInput.DecrementTrigger
				asChild={(arkProps) => (
					<IconButton
						tooltipLabel="Decrement"
						disabledReason="Minimum allowed value reached"
						triggerProps={arkProps()}
					>
						remove
					</IconButton>
				)}
			/>
			<ArkNumberInput.IncrementTrigger
				asChild={(arkProps) => (
					<IconButton
						tooltipLabel="Increment"
						disabledReason="Maximum allowed value reached"
						triggerProps={arkProps()}
					>
						{ICONS.add}
					</IconButton>
				)}
			/>
		</ArkNumberInput.Control>
	);
}

/** Routes the props to their parts: the consumer-only props (handled here),
 *  the MakeField props (label, error, the disabling set), the `<input>`'s own
 *  props, and the rest for the ark Root. */
function routeProps<Key>(props: NumberInputProps<Key>) {
	const [own, rest] = splitArkProps(props, [
		"leadingIconName",
		"onlyAllowTyping",
		"allowClearing",
		"ref",
		"min",
		"max",
		"onCommit",
		"resetKey",
	]);
	const [makeFieldProps, afterMakeField] = splitMakeFieldProps(rest);
	const [inputProps, arkRest] = splitProps(afterMakeField, INPUT_KEYS);
	return { own, makeFieldProps, inputProps, arkRest };
}

/**
 * Numeric input: `MakeField` (label/helper/error) wrapping `@ark-ui/solid`
 * `NumberInput`, with increment/decrement triggers, an optional scrubber and
 * leading icon. Clicking the wrapper focuses the input.
 *
 * Ported from EmboUI's NumberInput. React→Solid: no `forwardRef` (`ref` is a
 * plain prop forwarded to the input); EmboUI's double `onlyArkProps` is replaced
 * by `splitArkProps`/`splitProps`: `INPUT_KEYS` go to the `<input>`, the rest
 * to the Ark root. String `min`/`max` are parsed to numbers (throwing on a
 * non-numeric string, same message as EmboUI). `onlyAllowTyping` hides
 * scrubber + control.
 *
 * Commits: the draft and its rules live in `createCommitDraft`. The box keeps
 * the text being typed, so `value` can be the persisted value and the caller
 * needs no draft. `onCommit` fires once per finished edit (blur, Enter, a step
 * or clear press, a scrubber release) and only when the value differs from the
 * last committed one. Escape on a dirty box reverts it. A refused save reverts it
 * too, and a dirty box commits when it unmounts.
 *
 * Inc/dec triggers: each ark `Increment`/`DecrementTrigger` renders an
 * {@link IconButton} via `asChild`, passing ark's trigger props through
 * `triggerProps`. IconButton puts them on its button (so zag registers the
 * trigger) and supplies the label tooltip + the disabled dim (via BaseButton →
 * MakeDisablable) for free — no hand-rolled trigger button.
 */
export function NumberInput<Key = unknown>(
	props: NumberInputProps<Key>
): JSX.Element {
	const { own, makeFieldProps, inputProps, arkRest } = routeProps(props);
	// Override min/max with their parsed numeric forms (throws on NaN); forward
	// `disabled` to the ark Root so the input + triggers are actually disabled.
	const draft = createNumberDraft(props);
	const presses = boxPresses(draft);
	const rootProps = arkRootProps(
		props,
		arkRest,
		() => makeFieldProps.disabled,
		draft
	);
	const control = createFieldControl<HTMLInputElement>(() => own.ref);
	const isInvalid = createMemo(
		() => makeFieldProps.invalid === true || draft.problem() !== null
	);

	return (
		<MakeField
			{...makeFieldProps}
			required={props.required === true}
			invalid={isInvalid()}
			errorText={problemErrorText(
				draft.problem(),
				NUMBER_PROBLEMS,
				makeFieldProps.errorText
			)}
		>
			<ArkNumberInput.Root allowMouseWheel {...rootProps}>
				<Show when={!own.onlyAllowTyping}>
					<ArkNumberInput.Scrubber
						class={styles.scrubber}
						ref={presses.setScrubber}
					/>
				</Show>
				<div
					class={styles.inputWrapper}
					{...control.box}
					{...dirtyDraftAttribute(draft.isDirty())}
					data-invalid={isInvalid() ? "true" : undefined}
					onKeyDown={(event) => {
						revertOnEscape(event, draft);
					}}
				>
					<Show when={own.leadingIconName}>
						{(name) => <Icon class={styles.icon}>{name()}</Icon>}
					</Show>
					<ArkNumberInput.Input
						{...inputProps}
						ref={(element) => {
							control.setReference(element);
							draft.watchTyping(element);
						}}
					/>
					<Show when={own.allowClearing}>
						<ClearSlot
							isDisabled={makeFieldProps.disabled}
							draft={draft}
						/>
					</Show>
					<Show when={!own.onlyAllowTyping}>
						<StepControls onRef={presses.setSteps} />
					</Show>
				</div>
			</ArkNumberInput.Root>
		</MakeField>
	);
}
