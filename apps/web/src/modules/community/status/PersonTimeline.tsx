import { EmptyState, ToggleChip } from "@j-os/design-system";
import { For, Show, type JSX } from "solid-js";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { SubjectSide } from "../../../../convex/lib/activity/read.ts";
import { logUrl } from "../../../shared/log/logLinks.ts";
import { LogView } from "../../../shared/log/LogView.tsx";

import styles from "./PersonTimeline.module.scss";

/** Which side of the person a row can be on: what was done to them (Subject)
 *  or what they did (Actor). Both are on by default. */
export type PersonLogSide = SubjectSide;

const SIDES: { value: PersonLogSide; label: string }[] = [
	{ value: "about", label: "Subject" },
	{ value: "by", label: "Actor" },
];

/** The full log page for the sides a person's card has on. Subject alone goes
 *  to `person`, Actor alone to `actor`. Both, or neither, go to `person`: the
 *  log page has no filter that joins the two sides, so the card's "Open all
 *  logs" shows the rows about them, not both sides. */
export function personLogUrl(
	personId: Id<"people">,
	sides: ReadonlySet<PersonLogSide>
): string {
	return sides.has("by") && !sides.has("about")
		? logUrl({ actor: personId })
		: logUrl({ person: personId });
}

/** The sides with `side` switched: on becomes off, off becomes on. */
function toggled(
	sides: ReadonlySet<PersonLogSide>,
	side: PersonLogSide
): ReadonlySet<PersonLogSide> {
	const next = new Set(sides);
	if (next.has(side)) next.delete(side);
	else next.add(side);
	return next;
}

/** The side the query reads for the chips that are on: both, one, or none
 *  (no query at all). Each side keeps its own full window of rows. */
function sideOf(
	sides: ReadonlySet<PersonLogSide>
): PersonLogSide | "both" | undefined {
	if (sides.has("about") && sides.has("by")) return "both";
	if (sides.has("about")) return "about";
	if (sides.has("by")) return "by";
	return undefined;
}

/** The person's log: rows about them (Subject) and rows by them (Actor), with
 *  a chip per side. The chips choose what the query reads. The sheet owns the
 *  sides, so its header link can follow them. */
export function PersonTimeline(props: {
	personId: Id<"people">;
	sides: ReadonlySet<PersonLogSide>;
	onSidesChange: (sides: ReadonlySet<PersonLogSide>) => void;
}): JSX.Element {
	return (
		<div class={styles.panel}>
			<div class={styles.chips} role="group" aria-label="Show">
				<For each={SIDES}>
					{(option) => (
						<ToggleChip
							isPressed={props.sides.has(option.value)}
							onPressedChange={() => {
								props.onSidesChange(
									toggled(props.sides, option.value)
								);
							}}
						>
							{option.label}
						</ToggleChip>
					)}
				</For>
			</div>
			<Show
				when={sideOf(props.sides)}
				fallback={
					<EmptyState title="Turn on Subject or Actor to see rows" />
				}
			>
				{(side) => (
					<LogView
						source={{
							subject: { person: props.personId, side: side() },
						}}
						emptyTitle="No log yet"
					/>
				)}
			</Show>
		</div>
	);
}
