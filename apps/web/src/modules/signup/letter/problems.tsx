import { For, Show, type JSX } from "solid-js";

import type { SignUpForm } from "../signUpForm.ts";

import styles from "./Letter.module.scss";

/** A field's message, read where it is needed; null when the field is fine. */
type Message = () => string | null;

/** A wrong field's name, as the letter lists it, with its message. */
type Line = [name: string, message: Message];

/** A field is wrong on the page only once the reader has tried to send. */
function isWrong(form: SignUpForm, message: Message): boolean {
	return form.showsErrors() && message() !== null;
}

/** The state a blank shows for its message: `invalid` while it is wrong, and
 *  `describedBy` the id of its paragraph's list while it is wrong. Spread it
 *  on the blank. */
export function fieldState(
	form: SignUpForm,
	id: string,
	message: Message
): { invalid: boolean; describedBy: string | undefined } {
	const isInvalid = isWrong(form, message);
	return { invalid: isInvalid, describedBy: isInvalid ? id : undefined };
}

/** Each wrong field of a paragraph, as "<Name>: <message>". */
function listedProblems(form: SignUpForm, lines: Line[]): string[] {
	if (!form.showsErrors()) return [];
	return lines.flatMap(([name, message]) => {
		const text = message();
		return text === null ? [] : [`${name}: ${text}`];
	});
}

/** The wrong fields a paragraph lists under it: one element, which the
 *  paragraph's fields point at. */
export function Problems(props: {
	form: SignUpForm;
	id: string;
	lines: Line[];
}): JSX.Element {
	function listed() {
		return listedProblems(props.form, props.lines);
	}
	return (
		<Show when={listed().length > 0}>
			<p class={styles.bad} id={props.id}>
				<For each={listed()}>
					{(line) => <span class={styles.problem}>{line}</span>}
				</For>
			</p>
		</Show>
	);
}
