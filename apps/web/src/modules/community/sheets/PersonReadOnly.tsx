import { morphPart, PropertyRow, Query, Skeleton } from "@j-os/design-system";
import { For, type JSX, Show } from "solid-js";

import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import type { PersonRow } from "../../../../convex/people.ts";
import { useQuery } from "../../../shared/data/useQuery.ts";
import { ICONS } from "../../../shared/icons.ts";
import { LinkifiedText } from "../../../shared/links/LinkifiedText.tsx";
import { formatDate } from "../../../shared/time.ts";
import type {
	FundingStage,
	ProductStage,
	Vertical,
} from "../../../shared/venture/options.ts";
import { personFields } from "../fields.ts";
import { attendedEventsQuery } from "../queries.ts";
import { VentureLink } from "../VentureLink.tsx";

import {
	fundingStageLabel,
	productStageLabel,
	verticalsLabel,
} from "./labels.ts";
import styles from "./PersonDetail.module.scss";

/** A host's name as the sheet shows it: "—" when there is none. */
export function HostNameText(props: {
	name: string | null | undefined;
}): JSX.Element {
	return <span>{props.name ?? "—"}</span>;
}

/** A long answer as the sheet shows it: its links live and its line breaks kept. */
export function AnswerText(props: {
	text: string | null | undefined;
}): JSX.Element {
	return (
		<LinkifiedText
			text={props.text ?? undefined}
			class={styles.multiline}
		/>
	);
}

/** The person's verticals by their labels, or "—" when they have none. */
export function VerticalsText(props: {
	vertical: readonly Vertical[] | undefined;
}): JSX.Element {
	return (
		<span {...morphPart(personFields.vertical)}>
			{verticalsLabel(props.vertical) || "—"}
		</span>
	);
}

/** A product stage by its label, or "—" when it is not set. */
export function ProductStageText(props: {
	stage: ProductStage | null | undefined;
}): JSX.Element {
	return <span>{productStageLabel(props.stage ?? undefined) || "—"}</span>;
}

/** A funding stage by its label, or "—" when it is not set. */
export function FundingStageText(props: {
	stage: FundingStage | null | undefined;
}): JSX.Element {
	return <span>{fundingStageLabel(props.stage ?? undefined) || "—"}</span>;
}

/** The original read-only field list, shown when not editing. */
export function ReadOnlyDetail(props: { person: PersonRow }) {
	function person() {
		return props.person;
	}
	return (
		<div>
			<BoardDetail person={person()} />
			<PropertyRow field={personFields.email}>
				<span>{person().email}</span>
			</PropertyRow>
			<Show when={person().phone}>
				<PropertyRow field={personFields.phone}>
					<span>{person().phone}</span>
				</PropertyRow>
			</Show>
			{/* Access has moved to the Status section, as "Access until" and
			    only for the people who have an end date — it is a fact about
			    their standing, not a profile field, and it read as a permanent
			    "—" on everyone who never expires. */}
			<PropertyRow field={personFields.ventureName}>
				<span>{person().venture?.name ?? "—"}</span>
			</PropertyRow>
			<Show when={person().hostedById ?? person().hostedBy}>
				<PropertyRow field={personFields.hostedById}>
					<HostNameText name={person().hostName} />
				</PropertyRow>
			</Show>
			<PropertyRow icon={ICONS.vertical} label="Verticals">
				<VerticalsText vertical={person().vertical} />
			</PropertyRow>
			<AttendedEvents personId={person()._id} />
			<VentureDetail person={person()} />
		</div>
	);
}

/**
 * The event(s) that brought this person in, e.g. a hackathon visitor who later
 * applied — the visitor flow's own origin story. Read-only: derived from
 * attendance rows, not something edited here. Renders nothing for the common
 * case of someone who never attended an event.
 */
function AttendedEvents(props: { personId: Id<"people"> }) {
	const events = useQuery(
		attendedEventsQuery.query,
		() => attendedEventsQuery.args(props.personId),
		{ keepPreviousData: false }
	);
	return (
		<Query.Root data={events.data()}>
			<Query.Skeleton>
				<PropertyRow icon={ICONS.events} label="Came from">
					<Skeleton width="medium" />
				</PropertyRow>
			</Query.Skeleton>
			{/* Nobody came from an event: no row at all. */}
			<Query.Empty>{null}</Query.Empty>
			<Query.Content of={events.data()}>
				{(attended) => (
					<PropertyRow icon={ICONS.events} label="Came from">
						<span>
							{attended()
								.map((event) => event.name)
								.join(", ")}
						</span>
					</PropertyRow>
				)}
			</Query.Content>
		</Query.Root>
	);
}

/**
 * What the board recorded about this person: the score they were given and any
 * notes, plus when they applied.
 *
 * Only shown where there is something to show. A board member has no score and
 * no submission date; an applicant has both. This is the other half of the old
 * `ApplicationDetail`, which existed only because applications used to be a
 * separate table — the moment someone was approved, their score and the board's
 * own notes became unreachable.
 */
function BoardDetail(props: { person: Doc<"people"> }) {
	function person() {
		return props.person;
	}
	return (
		<>
			<Show when={typeof person().board?.score === "number"}>
				<PropertyRow icon="star" label="Score">
					<span>{String(person().board?.score)}</span>
				</PropertyRow>
			</Show>
			<Show when={person().submittedAt}>
				{(at) => (
					<PropertyRow icon={ICONS.date} label="Applied">
						<span {...morphPart(personFields.createdAt)}>
							{formatDate(at())}
						</span>
					</PropertyRow>
				)}
			</Show>
		</>
	);
}

/**
 * What they told us when they applied: what they are building, what they have
 * built before, why they want in.
 *
 * This lived only in the Applications sheet, which meant the moment someone
 * was approved the board could no longer see why they had approved them —
 * their own notes and the founder's own words disappeared behind the tab
 * change. The fields are on the person now, so the sheet shows them for the
 * whole lifecycle. Every row is conditional: a board member has none of this
 * and should not see nine empty labels.
 */
function VentureDetail(props: { person: Doc<"people"> }) {
	return (
		<>
			<VentureStory person={props.person} />
			<VentureProgress person={props.person} />
			<VentureReach person={props.person} />
		</>
	);
}

/** What they are building, what they have built before, and why they want in. */
function VentureStory(props: { person: Doc<"people"> }) {
	function venture() {
		return props.person.venture;
	}
	return (
		<>
			<Show when={venture()?.description}>
				<PropertyRow field={personFields.description}>
					<AnswerText text={venture()?.description} />
				</PropertyRow>
			</Show>
			<Show when={venture()?.pastBuilt}>
				<PropertyRow field={personFields.pastBuilt}>
					<AnswerText text={venture()?.pastBuilt} />
				</PropertyRow>
			</Show>
			<Show when={venture()?.whyJoin}>
				<PropertyRow field={personFields.whyJoin}>
					<AnswerText text={venture()?.whyJoin} />
				</PropertyRow>
			</Show>
		</>
	);
}

/** How far along the venture is: product stage, funding stage, team size. */
function VentureProgress(props: { person: Doc<"people"> }) {
	function venture() {
		return props.person.venture;
	}
	return (
		<>
			<Show when={venture()?.productStage}>
				<PropertyRow field={personFields.productStage}>
					<ProductStageText stage={venture()?.productStage} />
				</PropertyRow>
			</Show>
			<Show when={venture()?.fundingStage}>
				<PropertyRow field={personFields.fundingStage}>
					<FundingStageText stage={venture()?.fundingStage} />
				</PropertyRow>
			</Show>
			<Show when={typeof venture()?.teamSize === "number"}>
				<PropertyRow field={personFields.teamSize}>
					<span>{String(venture()?.teamSize)}</span>
				</PropertyRow>
			</Show>
		</>
	);
}

/** Where to find them: their links, and who referred them. */
function VentureReach(props: { person: Doc<"people"> }) {
	function venture() {
		return props.person.venture;
	}
	return (
		<>
			<Show when={(venture()?.links ?? []).length > 0}>
				<PropertyRow field={personFields.links}>
					<span class={styles.links}>
						<For each={venture()?.links}>
							{(link) => <VentureLink link={link} />}
						</For>
					</span>
				</PropertyRow>
			</Show>
			<Show when={venture()?.referral}>
				<PropertyRow field={personFields.referral}>
					<LinkifiedText text={venture()?.referral} />
				</PropertyRow>
			</Show>
		</>
	);
}
