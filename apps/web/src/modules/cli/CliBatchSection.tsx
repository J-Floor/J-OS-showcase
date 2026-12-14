import { Icon, PropertyRow } from "@j-os/design-system";
import type { FunctionReturnType } from "convex/server";
import { For } from "solid-js";

import type { api } from "../../../convex/_generated/api";
import type { PageCardRecord } from "../../../convex/cli/heldCard.ts";
import type { CliCards } from "../../shared/entity/cardEntry.ts";

import styles from "./CliBatchSection.module.scss";
import { UPDATE_APP_FOR_CHANGE } from "./cliCopy.ts";
import { Capitalised } from "./CliDialog.tsx";

type Page = Awaited<FunctionReturnType<typeof api.cli.approvals.forPage>>;
type Group = NonNullable<Page>["groups"][number];
export type HeldSection = { group: Group; item: Group["items"][number] };

const EFFECT_ICON = "warning";
const EFFECT_LABEL = "Effect";
const CHEVRON_ICON = "expand_less";

/** The card of a held command, one per record it holds: the record's fields, read-only, on the dialog surface.
 *  A build older than the server has no card for a newer command: it reads as an update prompt, not a crash. */
export function HeldRecords(props: {
	command: string;
	records: PageCardRecord[];
	cards: CliCards;
}) {
	return (
		<For each={props.records}>
			{(record) => {
				const Card = Object.hasOwn(props.cards, props.command)
					? props.cards[props.command]
					: undefined;
				return Card ? (
					<Card record={record} />
				) : (
					<p>{UPDATE_APP_FOR_CHANGE}</p>
				);
			}}
		</For>
	);
}

/** A batch section's heading: its action and entity, then its record's label in semibold.
 *  The action's first letter is capitalised in CSS. */
function BatchHeading(props: { section: HeldSection }) {
	return (
		<Capitalised>
			{`${props.section.group.action} ${props.section.group.entity} · `}
			<strong class={styles.recordLabel}>
				{props.section.item.label}
			</strong>
		</Capitalised>
	);
}

/** One batch section: its heading over its record's card, then the Effect row in warning text. */
export function CliBatchSection(props: {
	section: HeldSection;
	cards: CliCards;
}) {
	return (
		<section class={styles.section}>
			<div class={styles.heading}>
				<div class={styles.title}>
					<BatchHeading section={props.section} />
				</div>
				<Icon class={styles.chevron}>{CHEVRON_ICON}</Icon>
			</div>
			<div class={styles.body}>
				<HeldRecords
					command={props.section.group.command}
					records={props.section.item.records}
					cards={props.cards}
				/>
				<PropertyRow icon={EFFECT_ICON} label={EFFECT_LABEL}>
					<span class={styles.effect}>
						{props.section.group.effectLabel}
					</span>
				</PropertyRow>
			</div>
		</section>
	);
}
