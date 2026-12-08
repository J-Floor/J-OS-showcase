import { Field, type FieldTextareaProps } from "@ark-ui/solid/field";
import { type JSX } from "solid-js";

import {
	type CommitProps,
	dirtyDraftAttribute,
} from "../../utils/commitDraft.ts";
import { type PropsWithDisabling } from "../../utils/disablingProps.ts";
import { splitFieldPartProps } from "../../utils/makeFieldProps.ts";
import { splitArkProps } from "../../utils/splitArkProps.ts";
import {
	createTextCommit,
	textBlurHandler,
	textKeyDownHandler,
} from "../../utils/textCommit.ts";
import type { FieldInputEvent, MakeFieldOwnProps } from "../../utils/types.ts";
import { MakeField } from "../MakeField/MakeField.tsx";

import styles from "./TextArea.module.scss";

// FieldTextareaProps.onInput is event-based; TextArea exposes the string-value
// convenience signature (value, NOT event) that consumers already depend on.
export type TextAreaProps<Key = unknown> = PropsWithDisabling<
	Omit<FieldTextareaProps, "onInput" | "value" | "required"> &
		Omit<MakeFieldOwnProps, "required"> & {
			/** Called with the extracted string value on each input event. */
			onInput?: ((value: string) => void) | undefined;
			/** The persisted text. With `onCommit`, a blank or null value
			 *  shows as an empty field. */
			value?: string | null | undefined;
			/**
			 * Changing this drops the typed text, so the field shows the `value`
			 * prop again. A dirty draft commits first, under the key it began on.
			 */
			resetKey?: Key | undefined;
		} & CommitProps<string, Key>
>;

/**
 * Multiline field. Renders an Ark `Field.Textarea` inside `MakeField` so the
 * label / `aria-invalid` are auto-wired. Extends `FieldTextareaProps` so all
 * native textarea HTML props (`placeholder`, `rows`, `maxLength`, `readOnly`,
 * `name`, `ref`, keyboard/focus handlers, `autoresize`, etc.) pass through.
 *
 * `onInput` is narrowed to `(value: string) => void` — the component adapts it
 * internally to `InputEvent` so consumers receive the extracted string.
 *
 * With `onCommit`, the commit contract of `createTextCommit` applies. Enter
 * inserts a newline and does not commit; blur commits, and Escape reverts.
 */
export function TextArea<Key = unknown>(
	props: TextAreaProps<Key>
): JSX.Element {
	// Pull out our own props before anything else so they don't reach ark.
	const [own, rest] = splitArkProps(props, [
		"onInput",
		"onBlur",
		"onKeyDown",
		"onCommit",
		"resetKey",
		"value",
	]);

	// MakeField takes the label/helper/error, the field semantics, the
	// disabling set and the Field.Root props (`readOnly`/`id`/`ids`); the rest
	// goes to the textarea.
	const [makeFieldProps, textareaForward] = splitFieldPartProps(rest);
	const commit = createTextCommit<Key>(props);

	function isCommitting(): boolean {
		return props.onCommit !== undefined;
	}

	function handleInput(event: FieldInputEvent<HTMLTextAreaElement>): void {
		if (isCommitting()) {
			commit.onInput(event.currentTarget.value);
		}
		own.onInput?.(event.currentTarget.value);
	}

	return (
		<MakeField
			{...makeFieldProps}
			required={makeFieldProps.required === true}
			invalid={commit.isInvalid(makeFieldProps.invalid)}
			errorText={commit.errorText(makeFieldProps.errorText)}
		>
			<Field.Textarea
				class={styles.textarea}
				{...textareaForward}
				{...dirtyDraftAttribute(commit.isDirty())}
				value={
					isCommitting() ? commit.shown() : (own.value ?? undefined)
				}
				onInput={handleInput}
				onBlur={textBlurHandler(commit, isCommitting, () => own.onBlur)}
				onKeyDown={textKeyDownHandler(
					commit,
					isCommitting,
					false,
					() => own.onKeyDown
				)}
			/>
		</MakeField>
	);
}
