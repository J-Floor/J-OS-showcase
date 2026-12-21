import { isModifiedClick } from "@j-os/design-system";
import { Show, type JSX } from "solid-js";

import type { Id } from "../../../convex/_generated/dataModel";
import { useOpenLink } from "../entity/openLink.tsx";
import { personHref } from "../log/logLinks.ts";

import styles from "./Sender.module.scss";

/** The sender's name as text; the chat can bring a message without one. */
export function senderLabel(name: string): string {
	return name === "" ? "Unknown sender" : name;
}

/** The name opens the person's card, over the page on screen. */
function PersonLink(props: { name: string; id: Id<"people"> }): JSX.Element {
	const links = useOpenLink();
	return (
		<a
			class={styles.sender}
			href={personHref(props.id)}
			data-disable-row-click
			onPointerEnter={() => {
				links.warm(personHref(props.id));
			}}
			onClick={(event) => {
				event.stopPropagation();
				if (isModifiedClick(event)) return;
				event.preventDefault();
				links.open(personHref(props.id));
			}}
		>
			{props.name}
		</a>
	);
}

/** Who wrote it: a link when their phone number matched someone in the app,
 *  else plain text. */
export function Sender(props: {
	name: string;
	id?: Id<"people"> | undefined;
}): JSX.Element {
	return (
		<Show
			when={props.id}
			fallback={
				<span class={styles.plain}>{senderLabel(props.name)}</span>
			}
		>
			{(id) => <PersonLink name={props.name} id={id()} />}
		</Show>
	);
}
