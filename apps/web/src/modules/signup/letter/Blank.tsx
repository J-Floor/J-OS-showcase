import { For, type JSX } from "solid-js";

import { optionLabel } from "../../../shared/venture/options.ts";

import styles from "./Blank.module.scss";

/** The shared props of every blank: what it is called, what it holds, and
 *  whether it is wrong. `after` is the punctuation that follows it. */
type BlankProps = {
	/** The accessible name, which the old labels keep. */
	label: string;
	value: string;
	onValue: (value: string) => void;
	placeholder: string;
	/** The punctuation after the blank; it travels with the blank's last
	 *  character, so it never starts a line of its own. */
	after?: string | undefined;
	type?: "text" | "email" | "tel" | "url" | undefined;
	autocomplete?: string | undefined;
	inputMode?: "numeric" | undefined;
	/** Rewrites what was typed before it is kept, e.g. digits only. */
	clean?: ((value: string) => string) | undefined;
	/** The server's limit on the answer, so the field stops at it. */
	maxLength?: number | undefined;
	required?: boolean | undefined;
	invalid?: boolean | undefined;
	describedBy?: string | undefined;
};

/** The text a blank is as wide as: what it holds, or its placeholder. */
function sizerText(value: string, placeholder: string): string {
	return value === "" ? placeholder : value;
}

/**
 * A single-line blank in a sentence. Its sizer span carries the same type as
 * the input, so the blank is exactly as wide as its text, and the input fills
 * the same grid cell.
 */
export function Blank(props: BlankProps): JSX.Element {
	return (
		<span class={styles.unit}>
			<label
				class={styles.blank}
				data-empty={props.value === "" || undefined}
			>
				<span class={styles.sizer} aria-hidden="true">
					{sizerText(props.value, props.placeholder)}
				</span>
				{/* oxlint-disable-next-line react/forbid-elements -- a blank as wide as its text, where the browser's autofill must fill it; Input would change the size */}
				<input
					class={styles.input}
					type={props.type ?? "text"}
					size={1}
					autocomplete={props.autocomplete ?? "off"}
					inputmode={props.inputMode}
					maxlength={props.maxLength}
					aria-label={props.label}
					aria-required={props.required ? "true" : undefined}
					aria-invalid={props.invalid ? "true" : "false"}
					aria-describedby={props.describedBy}
					placeholder={props.placeholder}
					value={props.value}
					onInput={(event) => {
						const typed = event.currentTarget.value;
						const kept = props.clean ? props.clean(typed) : typed;
						props.onValue(kept);
						// A controlled input keeps what was typed when the value
						// does not change, so the cleaned text goes back in.
						if (kept !== typed) event.currentTarget.value = kept;
					}}
				/>
			</label>
			{props.after}
		</span>
	);
}

type StageBlankProps<Value extends string> = {
	label: string;
	value: Value | "";
	placeholder: string;
	after?: string | undefined;
	invalid?: boolean | undefined;
	describedBy?: string | undefined;
	options: readonly { value: Value; label: string }[];
	onValue: (value: Value | "") => void;
};

/** A stage blank: a native select laid transparent over its visible text,
 *  with a chevron. */
export function StageBlank<Value extends string>(
	props: StageBlankProps<Value>
): JSX.Element {
	function shown(): string {
		return props.value === ""
			? props.placeholder
			: optionLabel(props.options, props.value);
	}
	return (
		<span class={styles.unit}>
			<label
				class={`${styles.blank} ${styles.stage}`}
				data-empty={props.value === "" || undefined}
			>
				<span
					class={`${styles.sizer} ${styles.shown}`}
					classList={{ [styles.empty]: props.value === "" }}
					aria-hidden="true"
				>
					{shown()}
				</span>
				{/* oxlint-disable-next-line react/forbid-elements -- a select sized to its text inside the letter blank, and the phone's own picker opens for it; Select would change the size */}
				<select
					class={styles.select}
					aria-label={props.label}
					aria-required="true"
					aria-invalid={props.invalid ? "true" : "false"}
					aria-describedby={props.describedBy}
					value={props.value}
					onChange={(event) => {
						const picked = props.options.find(
							(option) =>
								option.value === event.currentTarget.value
						);
						props.onValue(picked?.value ?? "");
					}}
				>
					<option value="">{props.placeholder}</option>
					<For each={props.options}>
						{(option) => (
							<option value={option.value}>{option.label}</option>
						)}
					</For>
				</select>
			</label>
			{props.after}
		</span>
	);
}

/** A longer answer: a textarea that grows with its text, on ruled lines. */
export function LongBlank(props: {
	label: string;
	value: string;
	onValue: (value: string) => void;
	placeholder: string;
	maxLength?: number | undefined;
	invalid?: boolean | undefined;
	describedBy?: string | undefined;
	required?: boolean | undefined;
}): JSX.Element {
	return (
		<span class={styles.long}>
			<span class={styles.sizer} aria-hidden="true">
				{`${sizerText(props.value, props.placeholder)} `}
			</span>
			{/* oxlint-disable-next-line react/forbid-elements -- a textarea that grows with its text, inside the letter's width-follows-text blank; TextArea would change the size */}
			<textarea
				rows={2}
				maxlength={props.maxLength}
				aria-label={props.label}
				aria-required={props.required ? "true" : undefined}
				aria-invalid={props.invalid ? "true" : "false"}
				aria-describedby={props.describedBy}
				placeholder={props.placeholder}
				value={props.value}
				onInput={(event) => {
					props.onValue(event.currentTarget.value);
				}}
			/>
		</span>
	);
}
