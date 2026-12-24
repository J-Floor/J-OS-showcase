import type { JSX } from "solid-js";

import styles from "./FileInput.module.scss";

type FileInputProps = {
	/** Gets the hidden input element, so the caller can open it with `click()`. */
	ref: (element: HTMLInputElement) => void;
	accept: string;
	/** Read by screen readers, since the input itself is hidden. */
	label: string;
	disabled?: boolean;
	onPick: (file: File) => void;
};

/**
 * A hidden file input. The caller opens the file picker through its own button
 * (`ref`, then `click()`). The design system has no file picker, so this is the
 * one place a native file `<input>` is used. It clears its value after each
 * choice, so picking the same file again still fires `onPick`.
 */
export function FileInput(props: FileInputProps): JSX.Element {
	return (
		// oxlint-disable-next-line react/forbid-elements -- the design system has no file picker; this is the one native file input
		<input
			ref={props.ref}
			class={styles.fileInput}
			type="file"
			accept={props.accept}
			disabled={props.disabled}
			aria-label={props.label}
			onChange={(event) => {
				const chosen = event.currentTarget.files?.[0];
				event.currentTarget.value = "";
				if (chosen) props.onPick(chosen);
			}}
		/>
	);
}
