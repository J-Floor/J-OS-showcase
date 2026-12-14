import { useMutation } from "convex-solidjs";
import { type Accessor, type JSX, Show } from "solid-js";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { PERK_CATEGORY_LABELS } from "../../../convex/lib/perks.ts";
import type { PerkRow } from "../../../convex/perks.ts";
import {
	type CardMode,
	fixedField,
	modeOf,
	ModeRow,
} from "../../shared/entity/cardMode.tsx";
import { createEntityPatch } from "../../shared/entity/createEntityPatch.ts";
import { SheetSection } from "../../shared/entity/SheetSection.tsx";
import { InlineError } from "../../shared/InlineError.tsx";
import { LinkifiedText } from "../../shared/links/LinkifiedText.tsx";
import { SafeLink } from "../../shared/links/SafeLink.tsx";

import { perkFields } from "./fields.ts";
import { formatValidUntil } from "./perkDate.ts";
import {
	NoContactHint,
	PerkEditorRows,
	type PerkField,
	type PerkPatch,
} from "./PerkEditor.tsx";
import styles from "./PerkSheet.module.scss";

/** The partner's link row. The sheet shows it only when the perk has one. */
function PerkLinkRow(props: {
	mode: CardMode<PerkField>;
	perk: Accessor<PerkRow>;
}): JSX.Element {
	return (
		<ModeRow
			mode={props.mode}
			name="link"
			title={{ field: perkFields.link }}
			field={fixedField(props.perk().link)}
		>
			{(field) => (
				<Show when={field.value()}>
					{(link) => <SafeLink url={link()} class={styles.link} />}
				</Show>
			)}
		</ModeRow>
	);
}

/** The board contact's row: the contact's name, or the hint that a perk
 *  without one needs one. */
function ContactReadRow(props: {
	mode: CardMode<PerkField>;
	perk: Accessor<PerkRow>;
	contactNameOf: (contactId: Id<"people"> | null) => string | undefined;
}): JSX.Element {
	return (
		<ModeRow
			mode={props.mode}
			name="contactId"
			title={{ field: perkFields.contact }}
			field={fixedField(props.perk().contactId ?? null)}
		>
			{(field) => {
				const name = props.contactNameOf(field.value());
				return name === undefined ? (
					<NoContactHint />
				) : (
					<span>{name}</span>
				);
			}}
		</ModeRow>
	);
}

/**
 * The perk as every viewer reads it, under the title its sheet heads with:
 * its partner, until when it runs, who on the board handles requests, and
 * its terms. The link opens in a new tab and gives the partner's page no
 * handle on this one. The sheet heads with the title, so it shows no title
 * row; `withTitle` adds one after the partner, for a card with no header. A
 * held call (`cli`) shows the same text for the fields it names, and old → new
 * for a changed field. The sheet shows no link row for a perk without one;
 * `contactNameOf` names the contact a row shows.
 */
export function PerkReadOnlyRows(props: {
	perk: Accessor<PerkRow>;
	mode?: CardMode<PerkField> | undefined;
	withTitle?: boolean | undefined;
	contactNameOf: (contactId: Id<"people"> | null) => string | undefined;
}): JSX.Element {
	function mode(): CardMode<PerkField> {
		return modeOf(props.mode);
	}
	return (
		<>
			<ModeRow
				mode={mode()}
				name="partner"
				title={{ field: perkFields.partner }}
				field={fixedField(props.perk().partner)}
			>
				{(field) => <span>{field.value()}</span>}
			</ModeRow>
			<Show when={props.withTitle}>
				<ModeRow
					mode={mode()}
					name="title"
					title={{ field: perkFields.title }}
					field={fixedField(props.perk().title)}
				>
					{(field) => <span>{field.value()}</span>}
				</ModeRow>
			</Show>
			<ModeRow
				mode={mode()}
				name="category"
				title={{ field: perkFields.category }}
				field={fixedField(props.perk().category)}
			>
				{(field) => <span>{PERK_CATEGORY_LABELS[field.value()]}</span>}
			</ModeRow>
			<ModeRow
				mode={mode()}
				name="validUntil"
				title={{ field: perkFields.validUntil }}
				field={fixedField(props.perk().validUntil)}
			>
				{(field) => <span>{formatValidUntil(field.value())}</span>}
			</ModeRow>
			<Show when={props.perk().link}>
				<PerkLinkRow mode={mode()} perk={props.perk} />
			</Show>
			<ContactReadRow
				mode={mode()}
				perk={props.perk}
				contactNameOf={props.contactNameOf}
			/>
			<ModeRow
				mode={mode()}
				name="terms"
				title={{ field: perkFields.terms }}
				field={fixedField(props.perk().terms)}
			>
				{(field) => (
					<p class={styles.terms}>
						<LinkifiedText text={field.value()} />
					</p>
				)}
			</ModeRow>
		</>
	);
}

/** The "Details" section: the perk as anyone reads it or, while the board
 *  has the sheet unlocked, as editors that save each change at once. The
 *  save and its refusal live here, not in the editors, which unmount when
 *  the board locks the sheet: a refusal that lands just after still shows,
 *  as on the event sheet. */
export function PerkDetailsItem(props: {
	perk: Accessor<PerkRow>;
	isEditing: Accessor<boolean>;
	/** The sheet is open: a change failing once it closed toasts. */
	isOpen: Accessor<boolean>;
}) {
	const updatePerk = useMutation(api.perks.updatePerk);
	// A refusal belongs to the perk it was made for: the sheet steps from
	// perk to perk.
	const { patch, error } = createEntityPatch<PerkPatch, Id<"perks">>({
		key: () => props.perk()._id,
		write: (perkId, change) =>
			updatePerk.mutateAsync({ perkId, ...change }),
		isOpen: () => props.isOpen(),
	});
	return (
		<SheetSection value="details" title="Details">
			<Show
				when={props.isEditing()}
				fallback={
					<PerkReadOnlyRows
						perk={props.perk}
						contactNameOf={() => props.perk().contactName}
					/>
				}
			>
				<PerkEditorRows perk={props.perk} onPatch={patch} />
			</Show>
			<InlineError message={error()} />
		</SheetSection>
	);
}
