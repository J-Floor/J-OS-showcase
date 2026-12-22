import { Show, type JSX } from "solid-js";

import type { Id } from "../../../convex/_generated/dataModel";
import { RecordLink } from "../entity/RecordLink.tsx";
import { personHref } from "../log/logLinks.ts";

import styles from "./Sender.module.scss";

/** The sender's name as text; the chat can bring a message without one. */
export function senderLabel(name: string): string {
	return name === "" ? "Unknown sender" : name;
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
			{(id) => (
				<RecordLink href={personHref(id())}>{props.name}</RecordLink>
			)}
		</Show>
	);
}
