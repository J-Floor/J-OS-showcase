import { Field } from "@ark-ui/solid/field";
import { Show } from "solid-js";

import styles from "./Badge.module.scss";

/** An empty field is as long as its placeholder, "First name". */
const EMPTY_LENGTH = 10;

/** How many characters a name's type must fit on one line. The styles turn it
 *  into a size for the width there is: smaller the longer it is, never cut. */
export function nameLength(value: string): number {
	return value.length === 0 ? EMPTY_LENGTH : value.length;
}

/** A field on the badge: a large name, or the mail line. Built on Ark's
 *  `Field`, so the label, the invalid state and the error text are wired. */
export function BadgeName(props: {
	label: string;
	kind: "name" | "mail";
	/** Read only, such as while the form is sending. */
	isLocked?: boolean;
	/** Takes the focus when the badge turns to this side. */
	isFocusedByTurn?: boolean;
	value: string;
	placeholder: string;
	autocomplete: string;
	onValueChange: (value: string) => void;
	invalid?: boolean;
	errorId?: string;
	errorText?: string | undefined;
	describedBy?: string | undefined;
}) {
	return (
		<Field.Root
			required
			invalid={props.invalid ?? false}
			readOnly={props.isLocked ?? false}
			class={styles.field}
			style={{ "--badge-name-length": nameLength(props.value) }}
		>
			<Field.Label class={styles.visuallyHidden}>
				{props.label}
			</Field.Label>
			<Field.Input
				class={props.kind === "name" ? styles.name : styles.mail}
				type={props.kind === "mail" ? "email" : "text"}
				value={props.value}
				placeholder={props.placeholder}
				autocomplete={props.autocomplete}
				data-badge-focus={props.isFocusedByTurn ? "" : undefined}
				aria-describedby={props.describedBy}
				onInput={(event) => {
					props.onValueChange(event.currentTarget.value);
				}}
			/>
			<Show when={props.invalid && props.errorText}>
				<Field.ErrorText id={props.errorId} class={styles.error}>
					{props.errorText}
				</Field.ErrorText>
			</Show>
		</Field.Root>
	);
}
