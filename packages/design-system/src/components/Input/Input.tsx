import { Field, type FieldInputProps } from "@ark-ui/solid/field";
import { type JSX, Show } from "solid-js";

import {
	type CommitProps,
	dirtyDraftAttribute,
} from "../../utils/commitDraft.ts";
import { type PropsWithDisabling } from "../../utils/disablingProps.ts";
import {
	createFieldControl,
	splitFieldPartProps,
} from "../../utils/makeFieldProps.ts";
import { splitArkProps } from "../../utils/splitArkProps.ts";
import {
	callEventHandler,
	createTextCommit,
	textBlurHandler,
	textKeyDownHandler,
} from "../../utils/textCommit.ts";
import type { FieldInputEvent, MakeFieldOwnProps } from "../../utils/types.ts";
import { Icon, type IconProps } from "../Icon/Icon.tsx";
import { MakeField } from "../MakeField/MakeField.tsx";

import styles from "./Input.module.scss";

// Excludes type="number" since the consumer should use NumberInput instead.
type CustomFieldInputProps = Omit<FieldInputProps, "type"> & {
	type?: Exclude<JSX.InputHTMLAttributes<HTMLInputElement>["type"], "number">;
};

export type InputProps<Key = unknown> = PropsWithDisabling<
	Omit<MakeFieldOwnProps, "required"> &
		Omit<CustomFieldInputProps, "value"> & {
			/** Material Symbols ligature rendered before the input. */
			leadingIconName?: IconProps["children"] | undefined;
			/**
			 * Rendered after the input, inside the field — a shortcut hint, a
			 * unit, a clear button. Not an icon name, because the things that
			 * belong here are rarely icons; pass whatever it is.
			 */
			trailing?: JSX.Element;
			/** Alias for `onInput`, for consistency with other components. */
			onValueChange?:
				| ((event: FieldInputEvent<HTMLInputElement>) => void)
				| undefined;
			/** The whole field's element (label, box and hints), e.g. what
			 *  an overlay opens from (`morphFrom`). `ref` is the input. */
			rootRef?: ((element: HTMLDivElement) => void) | undefined;
			/** The persisted text. With `onCommit`, a blank or null value
			 *  shows as an empty field. */
			value?: string | null | undefined;
			/**
			 * Changing this drops the typed text, so the field shows the `value`
			 * prop again. A dirty draft commits first, under the key it began on.
			 * Pass the record's id when one field is reused for another record.
			 */
			resetKey?: Key | undefined;
		} & CommitProps<string, Key>
>;

/**
 * Single-line text input: `MakeField` (label/helper/error) wrapping
 * `@ark-ui/solid` `Field.Input`, with an optional leading icon. Clicking the
 * wrapper focuses the input.
 *
 * With `onCommit`, the field keeps a draft (see `createTextCommit`): typing
 * edits it, blur or Enter commits it once (trimmed; blank is null, and a
 * required field refuses blank), Escape reverts it, a refused save reverts it,
 * and a dirty draft commits when the field unmounts. Without `onCommit`, the
 * field shows `value` as given.
 *
 * Ported from EmboUI's Input. React→Solid: no `forwardRef` (`ref` is a plain
 * prop forwarded to the input); `onValueChange` is an alias merged with
 * `onInput`. `splitArkProps` separates consumer-only props from the props
 * forwarded to `Field.Input`. `type="number"` is excluded — use `NumberInput`.
 */
export function Input<Key = unknown>(props: InputProps<Key>): JSX.Element {
	// Consumer-only props (+ the props we handle ourselves) vs. the rest.
	const [own, rest] = splitArkProps(props, [
		"leadingIconName",
		"trailing",
		"onValueChange",
		"onInput",
		"onBlur",
		"onKeyDown",
		"onCommit",
		"resetKey",
		"value",
		"ref",
		"rootRef",
	]);
	// MakeField takes the label/helper/error, the field semantics, the full
	// disabling set and the Field.Root props (`readOnly`/`id`/`ids`).
	// Everything else goes to `Field.Input`, which inherits invalid/required/
	// disabled/readOnly from Field.Root via context.
	const [makeFieldProps, inputForward] = splitFieldPartProps(rest);
	const control = createFieldControl<HTMLInputElement>(() => own.ref);
	const commit = createTextCommit<Key>(props);

	function isCommitting(): boolean {
		return props.onCommit !== undefined;
	}

	function handleInput(event: FieldInputEvent<HTMLInputElement>): void {
		if (isCommitting()) {
			commit.onInput(event.currentTarget.value);
		}
		callEventHandler(own.onInput, event);
		own.onValueChange?.(event);
	}

	return (
		<MakeField
			{...makeFieldProps}
			required={makeFieldProps.required === true}
			invalid={commit.isInvalid(makeFieldProps.invalid)}
			errorText={commit.errorText(makeFieldProps.errorText)}
			ref={own.rootRef}
		>
			<div
				class={styles.inputWrapper}
				{...control.box}
				data-invalid={
					commit.isInvalid(makeFieldProps.invalid)
						? "true"
						: undefined
				}
			>
				<Show when={own.leadingIconName}>
					{(name) => <Icon class={styles.icon}>{name()}</Icon>}
				</Show>
				<Field.Input
					{...inputForward}
					{...dirtyDraftAttribute(commit.isDirty())}
					value={
						isCommitting()
							? commit.shown()
							: (own.value ?? undefined)
					}
					onInput={handleInput}
					onBlur={textBlurHandler(
						commit,
						isCommitting,
						() => own.onBlur
					)}
					onKeyDown={textKeyDownHandler(
						commit,
						isCommitting,
						true,
						() => own.onKeyDown
					)}
					ref={control.setReference}
				/>
				<Show when={own.trailing}>
					{(trailing) => (
						// `pointer-events: none` on the slot would kill a clear
						// button, so it stays interactive; the wrapper's
						// click-to-focus is what makes the rest of the field
						// behave like one input.
						<span class={styles.trailing}>{trailing()}</span>
					)}
				</Show>
			</div>
		</MakeField>
	);
}
