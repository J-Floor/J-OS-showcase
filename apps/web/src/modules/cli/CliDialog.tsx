import { Dialog, PHONE_QUERY, createMediaQuery } from "@j-os/design-system";
import { Show, type JSX } from "solid-js";

import styles from "./CliDialog.module.scss";
import { useCliOverlay } from "./cliOverlay.ts";

/** Text whose first letter is capitalised in CSS, not by rewriting the words. It is a block, so the
 *  first-letter rule reaches it. */
export function Capitalised(props: { children: JSX.Element }) {
	return <span class={styles.capitalised}>{props.children}</span>;
}

/** The CLI dialog over the app: a centred card on desktop, a bottom sheet on
 *  phone. It sits over the page on screen; closing it asks the CLI overlay to
 *  close, and the page underneath does not move. */
export function CliDialog(props: {
	label: string;
	/** The header's title; an end state has none, only the close button. */
	title?: JSX.Element;
	children: JSX.Element;
}) {
	const overlay = useCliOverlay();
	const isPhone = createMediaQuery(PHONE_QUERY);
	return (
		<Dialog.Root
			open={overlay.open()}
			morphId={false}
			onOpenChange={(open) => {
				if (!open) overlay.close();
			}}
			onExitComplete={overlay.exited}
		>
			<Dialog.Content
				aria-label={props.label}
				placement={isPhone() ? "bottom" : "center"}
			>
				<Dialog.Header>
					<Show when={props.title}>
						{(title) => <Dialog.Title>{title()}</Dialog.Title>}
					</Show>
				</Dialog.Header>
				{props.children}
			</Dialog.Content>
		</Dialog.Root>
	);
}
