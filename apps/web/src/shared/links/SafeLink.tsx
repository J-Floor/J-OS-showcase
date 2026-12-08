import { Icon, Tooltip } from "@j-os/design-system";
import { Show } from "solid-js";

import { ICONS } from "../icons.ts";

import styles from "./SafeLink.module.scss";
import { useFlaggedLinks } from "./useFlaggedLinks.ts";

/**
 * A link as the app shows it, with its verdict already known. One Safe
 * Browsing flagged is plain text with a warning, never something to click.
 */
export function SafeLinkView(props: {
	url: string;
	label?: string | undefined;
	class?: string | undefined;
	threat?: string | undefined;
}) {
	return (
		<Show
			when={props.threat}
			fallback={
				<a
					class={props.class}
					href={props.url}
					target="_blank"
					rel="noopener noreferrer"
				>
					{props.label ?? props.url}
				</a>
			}
		>
			{(threat) => (
				<span class={styles.flagged}>
					{props.label ?? props.url}
					<Tooltip.Anchor
						label={`Flagged by Safe Browsing: ${threat()}`}
						triggerTabIndex={0}
						class={styles.warning}
					>
						<Icon>{ICONS.warning}</Icon>
					</Tooltip.Anchor>
				</span>
			)}
		</Show>
	);
}

/** One link that looks up its own verdict. Text with several links goes
 *  through `LinkifiedText`, which asks once for all of them. */
export function SafeLink(props: {
	url: string;
	label?: string | undefined;
	class?: string | undefined;
}) {
	const flagged = useFlaggedLinks(() => [props.url]);
	return (
		<SafeLinkView
			url={props.url}
			label={props.label}
			class={props.class}
			threat={flagged()[props.url]}
		/>
	);
}
