import {
	createHoverIntent,
	isModifiedClick,
	MORPH_OF,
} from "@j-os/design-system";
import type { JSX } from "solid-js";

import { useOpenLink } from "./openLink.tsx";
import styles from "./RecordLink.module.scss";

/** What an element that opens a record at `href` does: loads the record's
 *  peek ahead (once the pointer rests on it, and on the press itself, since a
 *  touch has no hover: a first open needs something to morph into), then opens
 *  it over the page on screen. */
export function useRecordOpener(href: () => string) {
	const links = useOpenLink();
	function warm(): void {
		links.warm(href());
	}
	const hoverIntent = createHoverIntent(warm);
	return {
		onPointerEnter: hoverIntent.onPointerEnter,
		onPointerLeave: hoverIntent.onPointerLeave,
		onPointerDown: warm,
		open: () => {
			links.open(href());
		},
	};
}

/** A record's name in running text or a table cell. It reads as text with a
 *  tint on hover, and opens the record over the page on screen. A new tab
 *  (Ctrl or middle click) gets the record's page. */
export function RecordLink(props: {
	href: string;
	/** The id of the record: its sheet morphs out of the link and back. */
	morphOf?: string | undefined;
	children: JSX.Element;
}): JSX.Element {
	const opener = useRecordOpener(() => props.href);
	return (
		<a
			{...{ [MORPH_OF]: props.morphOf }}
			class={styles.link}
			href={props.href}
			data-disable-row-click
			onPointerEnter={opener.onPointerEnter}
			onPointerLeave={opener.onPointerLeave}
			onPointerDown={opener.onPointerDown}
			onClick={(event) => {
				event.stopPropagation();
				if (isModifiedClick(event)) return;
				event.preventDefault();
				opener.open();
			}}
		>
			{props.children}
		</a>
	);
}
