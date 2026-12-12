import clsx from "clsx";
import { splitProps, type JSX } from "solid-js";

import styles from "./ToggleChip.module.scss";

export type ToggleChipProps = {
	/** Whether the chip is on. Drives `aria-pressed` and the dimmed look when off. */
	isPressed: boolean;
	/** Called with the next state when the chip is clicked. */
	onPressedChange: (isPressed: boolean) => void;
	children: JSX.Element;
} & Omit<
	JSX.ButtonHTMLAttributes<HTMLButtonElement>,
	"children" | "type" | "aria-pressed" | "onClick"
>;

/**
 * A pill-shaped on/off filter chip: a `<button>` with `aria-pressed`. It dims
 * when off. Use it for a row of filters that each switch one thing on or off.
 */
export function ToggleChip(props: ToggleChipProps): JSX.Element {
	const [local, rest] = splitProps(props, [
		"isPressed",
		"onPressedChange",
		"children",
		"class",
	]);
	return (
		<button
			{...rest}
			type="button"
			class={clsx(
				styles.toggle,
				!local.isPressed && styles.off,
				local.class
			)}
			aria-pressed={local.isPressed}
			onClick={() => {
				local.onPressedChange(!local.isPressed);
			}}
		>
			{local.children}
		</button>
	);
}
