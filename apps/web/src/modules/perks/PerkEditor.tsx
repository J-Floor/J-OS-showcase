import {
	type CommitResult,
	DatePicker,
	EditableText,
	PropertyRow,
} from "@j-os/design-system";
import type { FunctionArgs } from "convex/server";
import { type Accessor, type JSX } from "solid-js";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import type { PerkCategory } from "../../../convex/lib/perks.ts";
import { NAME_MAX, TEXT_MAX } from "../../../convex/lib/validate.ts";
import type { PerkRow } from "../../../convex/perks.ts";
import { Can } from "../../lib/ability.tsx";
import { OptionSelect } from "../../shared/components/OptionSelect.tsx";
import { PersonSelect } from "../../shared/components/PersonSelect.tsx";
import { useBoardLevel } from "../../shared/data/boardLevel.tsx";
import type { SyncedField } from "../../shared/syncedField.ts";

import { perkFields } from "./fields.ts";
import styles from "./PerkEditor.module.scss";
import { PERK_CATEGORY_OPTIONS } from "./perkOptions.ts";

/** The fields one edit writes: any subset of what `updatePerk` takes. */
export type PerkPatch = Omit<
	FunctionArgs<typeof api.perks.updatePerk>,
	"perkId"
>;

/** The perk fields a card's mode can show, by the record's schema names. */
export type PerkField =
	| "partner"
	| "title"
	| "terms"
	| "category"
	| "link"
	| "validUntil"
	| "contactId";

/** Where the contact goes on a perk without one, for the board, who can
 *  pick one. */
const NO_CONTACT_HINT = "No contact. Pick one.";

/** Saves `patch` to the perk `key` names: the row the edit began on, or
 *  the one shown when no key is given. */
type RowProps = {
	perk: Accessor<PerkRow>;
	onPatch: (patch: PerkPatch, key?: Id<"perks">) => CommitResult;
};

/** The required text fields: their row, their limit and the patch a commit
 *  writes. The terms run long, so they get a multiline editor. */
const TEXT_FIELDS = {
	partner: {
		field: perkFields.partner,
		maxLength: NAME_MAX,
		isMultiline: false,
		patch: (value: string): PerkPatch => ({ partner: value }),
	},
	title: {
		field: perkFields.title,
		maxLength: NAME_MAX,
		isMultiline: false,
		patch: (value: string): PerkPatch => ({ title: value }),
	},
	terms: {
		field: perkFields.terms,
		maxLength: TEXT_MAX,
		isMultiline: true,
		patch: (value: string): PerkPatch => ({ terms: value }),
	},
};

/** A required text field's spec, from `TEXT_FIELDS`. */
type TextSpec = (typeof TEXT_FIELDS)[keyof typeof TEXT_FIELDS];

/** A required text field, committed on blur. The server refuses one left
 *  blank ("Partner, perk and terms are required."), and the refusal shows
 *  under the fields. */
function TextRow(
	props: RowProps & { name: keyof typeof TEXT_FIELDS }
): JSX.Element {
	function text(): TextSpec {
		return TEXT_FIELDS[props.name];
	}
	const field: SyncedField<string, Id<"perks">> = {
		value() {
			return props.perk()[props.name];
		},
		commit: (value, key) => props.onPatch(text().patch(value), key),
	};
	return (
		<PropertyRow field={text().field}>
			<EditableText
				label={text().field.label}
				value={field.value()}
				maxLength={text().maxLength}
				multiline={text().isMultiline}
				required
				resetKey={props.perk()._id}
				onCommit={(next, key) => field.commit(next, key)}
			/>
		</PropertyRow>
	);
}

/** The category, saved as soon as another one is picked. */
function CategoryRow(props: RowProps): JSX.Element {
	const field: SyncedField<PerkCategory, Id<"perks">> = {
		value() {
			return props.perk().category;
		},
		commit: (category, key) => props.onPatch({ category }, key),
	};
	return (
		<PropertyRow field={perkFields.category}>
			<OptionSelect
				label={perkFields.category.label}
				labelHidden
				options={PERK_CATEGORY_OPTIONS}
				value={field.value()}
				required
				resetKey={props.perk()._id}
				onCommit={(category, key) => field.commit(category, key)}
			/>
		</PropertyRow>
	);
}

/** The end date, saved when another one is picked. Its clear button removes
 *  the date, and the perk then never expires. */
function ValidUntilRow(props: RowProps): JSX.Element {
	const field: SyncedField<string | null, Id<"perks">> = {
		value() {
			return props.perk().validUntil ?? null;
		},
		commit: (validUntil, key) => props.onPatch({ validUntil }, key),
	};
	return (
		<PropertyRow field={perkFields.validUntil}>
			<DatePicker
				label={perkFields.validUntil.label}
				labelHidden
				allowClearing
				clearLabel="Clear the end date"
				value={field.value()}
				resetKey={props.perk()._id}
				onCommit={(validUntil, key) => field.commit(validUntil, key)}
			/>
		</PropertyRow>
	);
}

/** The partner's link, committed on blur. Emptying it sends `null`, which
 *  removes the link. */
function LinkRow(props: RowProps): JSX.Element {
	const field: SyncedField<string | null, Id<"perks">> = {
		value() {
			return props.perk().link ?? null;
		},
		commit: (link, key) => props.onPatch({ link }, key),
	};
	return (
		<PropertyRow field={perkFields.link}>
			<EditableText
				label={perkFields.link.label}
				value={field.value()}
				placeholder="https://…"
				maxLength={TEXT_MAX}
				resetKey={props.perk()._id}
				onCommit={(next, key) => field.commit(next, key)}
			/>
		</PropertyRow>
	);
}

/** The board contact, picked from the board and admins with access. A perk
 *  needs one, so it can be changed but not cleared. */
function ContactRow(props: RowProps): JSX.Element {
	const boardLevel = useBoardLevel();
	const field: SyncedField<Id<"people"> | null, Id<"perks">> = {
		value() {
			return props.perk().contactId ?? null;
		},
		// A perk needs a contact, so a cleared pick sends nothing.
		commit(contactId, key) {
			if (contactId === null) return;
			return props.onPatch({ contactId }, key);
		},
	};
	return (
		<PropertyRow field={perkFields.contact}>
			<PersonSelect
				label={perkFields.contact.label}
				people={boardLevel.data() ?? []}
				value={field.value()}
				placeholder={NO_CONTACT_HINT}
				required
				resetKey={props.perk()._id}
				onCommit={(contactId, key) => field.commit(contactId, key)}
			/>
		</PropertyRow>
	);
}

/**
 * The perk's fields as editors, for the board while the sheet is unlocked,
 * in the order the read-only rows show them. Each change saves on its own
 * through `onPatch`: text on blur, pickers on change. Clearing the link or
 * the end date sends `null`, which removes it. Held calls and a locked sheet
 * never render these: they show the read-only text rows.
 */
export function PerkEditorRows(props: RowProps): JSX.Element {
	return (
		<>
			<TextRow name="partner" perk={props.perk} onPatch={props.onPatch} />
			<TextRow name="title" perk={props.perk} onPatch={props.onPatch} />
			<CategoryRow perk={props.perk} onPatch={props.onPatch} />
			<ValidUntilRow perk={props.perk} onPatch={props.onPatch} />
			<LinkRow perk={props.perk} onPatch={props.onPatch} />
			<ContactRow perk={props.perk} onPatch={props.onPatch} />
			<TextRow name="terms" perk={props.perk} onPatch={props.onPatch} />
		</>
	);
}

/** The read-only contact row of a perk without a contact. The board, who
 *  can pick one, is told to. */
export function NoContactHint(): JSX.Element {
	return (
		<Can
			I="manage"
			the="Perks"
			fallback={<span class={styles.hint}>No contact</span>}
		>
			<span class={styles.hint}>{NO_CONTACT_HINT}</span>
		</Can>
	);
}
