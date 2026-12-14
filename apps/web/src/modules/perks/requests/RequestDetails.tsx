import {
	Morph,
	PropertyRow,
	createHoverIntent,
	defineFields,
} from "@j-os/design-system";
import { Show, type Accessor, type JSX } from "solid-js";

import {
	PERK_REQUEST_STATUS_LABELS,
	type PerkRequestStatus,
} from "../../../../convex/lib/perks.ts";
import { SITE_TIMEZONE } from "../../../../convex/lib/time.ts";
import type { PerkRequestRow } from "../../../../convex/perkRequests.ts";
import { PersonListItem } from "../../../shared/components/PersonListItem.tsx";
import {
	type CardMode,
	fixedField,
	ModeValue,
} from "../../../shared/entity/cardMode.tsx";
import { warmPeek } from "../../../shared/entity/lazyPeek.tsx";
import { useOpenPeek } from "../../../shared/entity/openEntity.ts";
import { SheetSection } from "../../../shared/entity/SheetSection.tsx";
import { ICONS } from "../../../shared/icons.ts";
import { LinkifiedText } from "../../../shared/links/LinkifiedText.tsx";
import { formatDateIn } from "../../../shared/time.ts";
import { personEntity } from "../../community/entity.ts";
import { perksEntity } from "../entity.ts";
import { perkFields } from "../fields.ts";

import styles from "./RequestSheet.module.scss";

/** A request's fields, as its sheet lists them. */
export const requestFields = defineFields({
	requester: { label: "Requester", icon: ICONS.person },
	// The perk's title field under the key the Requests tab's Perk column
	// has: spread whole, its own `title` key would clash with this one.
	perk: { label: perkFields.title.label, icon: perkFields.title.icon },
	venture: { label: "Venture", icon: ICONS.venture },
	contact: perkFields.contact,
	requestedAt: { label: "Requested on", icon: ICONS.date },
	note: { label: "Note", icon: ICONS.description },
	status: { label: "Status", icon: ICONS.status },
});

/** The perk as the Requests tab names it, opening its own peek: the perk's
 *  sheet morphs out of this row and back into it. The peek loads once the
 *  pointer rests on it and on the press, as `PersonListItem`'s `warm` does:
 *  without it, a first open has nothing to morph into. */
function PerkLink(props: { request: Accessor<PerkRequestRow> }): JSX.Element {
	const openPeek = useOpenPeek();
	const hoverIntent = createHoverIntent(() => {
		warmPeek(perksEntity);
	});
	return (
		<Morph
			morphId={props.request().perkId}
			asChild={(morph) => (
				<button
					{...morph()}
					type="button"
					class={styles.link}
					onPointerEnter={hoverIntent.onPointerEnter}
					onPointerLeave={hoverIntent.onPointerLeave}
					onPointerDown={() => {
						warmPeek(perksEntity);
					}}
					onClick={() => {
						openPeek(perksEntity, props.request().perkId);
					}}
				>
					{props.request().partner} · {props.request().perkTitle}
				</button>
			)}
		/>
	);
}

/** Who asked and for what, from where, and what they wrote. The requester
 *  and the perk each open their own peek. */
export function RequestDetailsSection(props: {
	request: Accessor<PerkRequestRow>;
}): JSX.Element {
	const openPeek = useOpenPeek();
	return (
		<SheetSection value="details" title="Details">
			<PropertyRow field={requestFields.requester}>
				<PersonListItem
					name={props.request().requesterName}
					detail={props.request().requesterEmail}
					open={() => {
						openPeek(personEntity, props.request().personId);
					}}
					warm={() => {
						warmPeek(personEntity);
					}}
					morphOf={props.request().personId}
				/>
			</PropertyRow>
			<PerkRequestPerkRow
				content={<PerkLink request={props.request} />}
			/>
			<PropertyRow field={requestFields.venture}>
				<span>{props.request().ventureName ?? "No venture"}</span>
			</PropertyRow>
			<PropertyRow field={requestFields.contact}>
				<span>{props.request().contactName ?? "No contact"}</span>
			</PropertyRow>
			<PropertyRow field={requestFields.requestedAt}>
				<span>
					{formatDateIn(props.request().requestedAt, SITE_TIMEZONE)}
				</span>
			</PropertyRow>
			<Show when={props.request().note}>
				{(note) => <PerkRequestNoteRow note={note()} />}
			</Show>
		</SheetSection>
	);
}

/** The perk row of a request, shared by the sheet and the card. The sheet's content is its perk link;
 *  the card's is the perk's name. Not keyed as the perk: the line under the sheet's title is, and one
 *  end has one value per key. */
export function PerkRequestPerkRow(props: {
	content: JSX.Element;
}): JSX.Element {
	return (
		<PropertyRow
			label={requestFields.perk.label}
			icon={requestFields.perk.icon}
		>
			{props.content}
		</PropertyRow>
	);
}

/** The note row of a request, shared by the sheet and the card. */
export function PerkRequestNoteRow(props: { note: string }): JSX.Element {
	return (
		<PropertyRow field={requestFields.note}>
			<p class={styles.note}>
				<LinkifiedText text={props.note} />
			</p>
		</PropertyRow>
	);
}

/** The status row of a held perk call, read-only: the status it sets, old → new when the call holds
 *  a before value. Shared by the card; the sheet does not show it. */
export function PerkRequestStatusRow(props: {
	mode: CardMode<PerkRequestCardField>;
	status: PerkRequestStatus;
}): JSX.Element {
	return (
		<PropertyRow field={requestFields.status}>
			<ModeValue
				mode={props.mode}
				name="status"
				field={fixedField(props.status)}
			>
				{(field) => <span>{statusTextOf(field.value())}</span>}
			</ModeValue>
		</PropertyRow>
	);
}

/** The request fields a held perk call shows: the perk it asks for, its note, and the status it sets. */
export type PerkRequestCardField = "perkId" | "note" | "status";

/** A status as its label. */
function statusTextOf(status: PerkRequestStatus | undefined): string {
	return status === undefined ? "" : PERK_REQUEST_STATUS_LABELS[status];
}
