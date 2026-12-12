import { Segment } from "@j-os/design-system";
import { For, type JSX } from "solid-js";

import type { Id } from "../../../../convex/_generated/dataModel";
import { logUrl } from "../../../shared/log/logLinks.ts";
import { LogView, type LogSubject } from "../../../shared/log/LogView.tsx";

import styles from "./PersonTimeline.module.scss";

/** Which side of the person the log shows: what was done to them (Subject)
 *  or what they did (Actor). */
export type PersonLogSide = "about" | "by";

const SIDES: { value: PersonLogSide; label: string }[] = [
	{ value: "about", label: "Subject" },
	{ value: "by", label: "Actor" },
];

/** The full log page for one side of a person: rows about them, or rows by them. */
export function personLogUrl(
	personId: Id<"people">,
	side: PersonLogSide
): string {
	return side === "about"
		? logUrl({ person: personId })
		: logUrl({ actor: personId });
}

/** The person's log, with a switch between the rows about them and the rows
 *  by them. The sheet owns the side, so its header link can follow it. */
export function PersonTimeline(props: {
	personId: Id<"people">;
	side: PersonLogSide;
	onSideChange: (side: PersonLogSide) => void;
}): JSX.Element {
	function subject(): LogSubject {
		return { person: props.personId, side: props.side };
	}
	return (
		<div class={styles.panel}>
			<Segment.Root
				aria-label="Show"
				orientation="horizontal"
				value={props.side}
				onValueChange={(details) => {
					const next = SIDES.find(
						(option) => option.value === details.value
					);
					if (next) props.onSideChange(next.value);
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
			<LogView source={{ subject: subject() }} emptyTitle="No log yet" />
		</div>
	);
}
