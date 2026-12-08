import { type JSX, Show, splitProps } from "solid-js";

import { type CommitProps } from "../../utils/commitDraft.ts";
import { Input, type InputProps } from "../Input/Input.tsx";
import { TextArea } from "../TextArea/TextArea.tsx";

export type EditableTextProps<Key = unknown> = Pick<
	InputProps,
	"label" | "class" | "placeholder" | "maxLength"
> &
	CommitProps<string, Key> & {
		/** The persisted (server) text the field mirrors while it is not being
		 *  edited. A blank or null value shows as an empty field. */
		value: string | null | undefined;
		/** Render a multiline `TextArea` instead of a single-line `Input`. */
		multiline?: boolean | undefined;
		/** Marks the field invalid, with `errorText` below it. */
		invalid?: boolean | undefined;
		/** The error text shown while the field is invalid. */
		errorText?: string | undefined;
		/** Changing this drops the typed text, and a dirty draft commits first
		 *  under the key it began on. Pass the record's id when one field is
		 *  reused for another record. */
		resetKey?: Key | undefined;
	};

/**
 * Inline text editor that mirrors a server value: the edit-in-place convention
 * used across tables and detail sheets. It is an `Input` (or a `TextArea` with
 * `multiline`) with its label hidden, so the commit contract is the field's:
 * the edit commits on blur or Enter (once, trimmed), Escape reverts, a blank
 * value is null (or refused while `required`), a refused save reverts, and a
 * dirty edit commits when the field unmounts, including when `multiline`
 * flips.
 *
 * An inline editor sits where its context (a column header, a row title)
 * already says what it is, so `label` is visually hidden: it is the field's
 * accessible name.
 */
export function EditableText<Key = unknown>(
	props: EditableTextProps<Key>
): JSX.Element {
	const [, fieldProps] = splitProps(props, ["multiline"]);
	return (
		<Show
			when={props.multiline}
			fallback={
				<Input<Key>
					{...fieldProps}
					labelHidden
					invalid={props.invalid === true}
				/>
			}
		>
			<TextArea<Key>
				{...fieldProps}
				labelHidden
				invalid={props.invalid === true}
			/>
		</Show>
	);
}
