import { Button, Segment } from "@j-os/design-system";
import { createSignal, For, type JSX } from "solid-js";

import type { Id } from "../../../../convex/_generated/dataModel";
import { logUrl } from "../../../shared/log/logLinks.ts";
import { LogView, type LogSubject } from "../../../shared/log/LogView.tsx";

import styles from "./PersonTimeline.module.scss";

/** Which side of the person the history shows: what they did to others, or
 *  what was done to them (and by whom). */
type Side = "about" | "by";

const SIDES: { value: Side; label: string }[] = [
	{ value: "about", label: "About them" },
	{ value: "by", label: "By them" },
];

/** The person's history, with a switch between what happened to them and
 *  what they did. "Open in log" carries the side on screen. */
export function PersonTimeline(props: { personId: Id<"people"> }): JSX.Element {
	const [side, setSide] = createSignal<Side>("about");
	function subject(): LogSubject {
		return { person: props.personId, side: side() };
	}
	return (
		<div class={styles.panel}>
			<Segment.Root
				label="Whose history"
				orientation="horizontal"
				value={side()}
				onValueChange={(details) => {
					const next = SIDES.find(
						(option) => option.value === details.value
					);
					if (next) setSide(next.value);
				}}
			>
				<For each={SIDES}>
					{(option) => (
						<Segment.Item value={option.value}>
							{option.label}
						</Segment.Item>
					)}
				</For>
			</Segment.Root>
			<LogView
				source={{ subject: subject() }}
				emptyTitle="No history yet"
			/>
			<div>
				<Button
					as="a"
					href={
						side() === "about"
							? logUrl({ person: props.personId })
							: logUrl({ actor: props.personId })
					}
					variant="tertiary"
				>
					Open in log
				</Button>
			</div>
		</div>
	);
}
