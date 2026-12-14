import clsx from "clsx";
import { splitProps, type JSX } from "solid-js";

import styles from "./InlineCode.module.scss";

export type InlineCodeProps = JSX.HTMLAttributes<HTMLElement>;

/**
 * Code inside running text: a command, a flag, a key name. Set in the mono
 * family; the colour comes from the text around it.
 */
export function InlineCode(props: InlineCodeProps): JSX.Element {
	const [local, rest] = splitProps(props, ["class", "children"]);
	return (
		<code {...rest} class={clsx(styles.inlineCode, local.class)}>
			{local.children}
		</code>
	);
}
