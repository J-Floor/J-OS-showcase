import { EditableText, PropertyRow } from "@j-os/design-system";
import { useMutation } from "convex-solidjs";
import type { FunctionArgs } from "convex/server";
import type { Result } from "neverthrow";
import { type Accessor, type JSX, Show } from "solid-js";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { PersonRow } from "../../../../convex/people.ts";
import type { ClientError } from "../../../lib/call.ts";
import { heldNameOf } from "../../../shared/entity/cardEntry.ts";
import {
	type CardMode,
	isReadOnly,
	isShown,
	ModeRow,
	modeOf,
} from "../../../shared/entity/cardMode.tsx";
import { createEntityPatch } from "../../../shared/entity/createEntityPatch.ts";
import { ICONS } from "../../../shared/icons.ts";
import { InlineError } from "../../../shared/InlineError.tsx";
import { HostSelect } from "../columns/HostSelect.tsx";
import { personFields } from "../fields.ts";
import {
	CompanyField,
	DescriptionRow,
	FundingStageField,
	PastBuiltField,
	PhoneField,
	type PersonField,
	ProductStageField,
	ReferralField,
	VerticalField,
	WhyJoinField,
} from "../ProfileFields.tsx";

import { HostNameText } from "./PersonReadOnly.tsx";

/** The fields one edit changes: `people.update`'s arguments bar the id. */
export type PersonPatch = Omit<FunctionArgs<typeof api.people.update>, "id">;

/** The email row. An email edit saves at once; a refused change shows its
 * reason beside the field, under the row it was made for. */
function EmailEditor(props: {
	person: PersonRow;
	isOpen: Accessor<boolean>;
	mode?: CardMode<PersonField> | undefined;
}) {
	function person() {
		return props.person;
	}
	const update = useMutation(api.people.update);
	// The sheet is re-used as the board steps through rows, so a refusal for
	// one person never shows on the next, and a late one for a previous row
	// never shows here.
	const email = createEntityPatch<{ email: string }, Id<"people">>({
		key: () => person()._id,
		write: (id, change) => update.mutateAsync({ id, ...change }),
		isOpen: () => props.isOpen(),
		failedMessage: "Could not change the email.",
	});
	return (
		<>
			<ModeRow<PersonField, string, Id<"people">>
				mode={props.mode}
				name="email"
				title={{ field: personFields.email }}
				field={{
					value: () => person().email,
					commit: (value, key) => email.patch({ email: value }, key),
				}}
			>
				{(field, isLocked) => (
					<Show
						when={!isLocked}
						fallback={<span>{field.value()}</span>}
					>
						<EditableText
							label={personFields.email.label}
							value={field.value()}
							required
							resetKey={person()._id}
							onCommit={(value, key) =>
								email.patch({ email: value }, key)
							}
						/>
					</Show>
				)}
			</ModeRow>
			<InlineError message={email.error()} />
		</>
	);
}

/** A guest's host, re-picked here. The write is `people.setHost`, not
 *  `people.update`, so the row has its own save; a refusal shows beside it.
 *  In the card modes the host is its name as text, not a picker. */
function HostedByRow(props: {
	person: PersonRow;
	isOpen: Accessor<boolean>;
	mode?: CardMode<PersonField> | undefined;
	/** The display names of the ids a held call names; a read-only host reads its own name from here. */
	names?: Record<string, string> | undefined;
}) {
	const setHost = useMutation(api.people.setHost);
	const host = createEntityPatch<
		{ hostedById: Id<"people"> | null },
		Id<"people">
	>({
		key: () => props.person._id,
		write: (id, change) => setHost.mutateAsync({ id, ...change }),
		isOpen: () => props.isOpen(),
		failedMessage: "Could not change the host.",
	});
	return (
		<>
			<ModeRow<PersonField, Id<"people"> | null | undefined, Id<"people">>
				mode={props.mode}
				name="hostedById"
				title={{ field: personFields.hostedById }}
				field={{
					value: () => props.person.hostedById,
					commit: (hostedById, key) =>
						host.patch({ hostedById: hostedById ?? null }, key),
				}}
			>
				{(field, isLocked) => (
					<Show
						when={!isLocked}
						fallback={
							<HostNameText
								name={heldNameOf(
									props.names ?? {},
									field.value()
								)}
							/>
						}
					>
						<HostSelect
							value={field.value()}
							legacyHost={props.person.hostedBy}
							resetKey={props.person._id}
							onCommit={(hostedById, key) =>
								host.patch({ hostedById }, key)
							}
						/>
					</Show>
				)}
			</ModeRow>
			<InlineError message={host.error()} />
		</>
	);
}

/** The first and last name rows: each saves through the sheet's patch, and reads only in the card modes. */
function NameRows(props: {
	person: PersonRow;
	mode: CardMode<PersonField>;
	patch: (
		change: PersonPatch,
		key?: Id<"people">
	) => Promise<Result<unknown, ClientError>>;
}): JSX.Element {
	return (
		<>
			<ModeRow<PersonField, string, Id<"people">>
				mode={props.mode}
				name="firstName"
				title={{ icon: ICONS.name, label: "First name" }}
				field={{
					value: () => props.person.firstName,
					commit: (value, key) =>
						props.patch({ firstName: value }, key),
				}}
			>
				{(field, isLocked) => (
					<Show
						when={!isLocked}
						fallback={<span>{field.value()}</span>}
					>
						<EditableText
							label={personFields.firstName.label}
							value={field.value()}
							required
							resetKey={props.person._id}
							onCommit={(value, key) =>
								props.patch({ firstName: value }, key)
							}
						/>
					</Show>
				)}
			</ModeRow>
			<ModeRow<PersonField, string, Id<"people">>
				mode={props.mode}
				name="lastName"
				title={{ icon: ICONS.name, label: "Last name" }}
				field={{
					value: () => props.person.lastName,
					commit: (value, key) =>
						props.patch({ lastName: value }, key),
				}}
			>
				{(field, isLocked) => (
					<Show
						when={!isLocked}
						fallback={<span>{field.value()}</span>}
					>
						<EditableText
							label={personFields.lastName.label}
							value={field.value()}
							required
							resetKey={props.person._id}
							onCommit={(value, key) =>
								props.patch({ lastName: value }, key)
							}
						/>
					</Show>
				)}
			</ModeRow>
		</>
	);
}

/** Editable field list; saves each field via `people.update` on blur/change,
 * reporting to the sheet's save status. Mounted only in edit mode (so the
 * read-only view needs no Convex mutation). `isOpen`: the sheet is open, so
 * a save failing once it closed toasts. `mode`: the card modes render the same
 * rows read-only; in those modes a held value shows its old → new. */
export function EditableDetail(props: {
	person: PersonRow;
	isOpen: Accessor<boolean>;
	mode?: CardMode<PersonField> | undefined;
	/** The display names of the ids a held call names (the card's `names`). */
	names?: Record<string, string> | undefined;
}) {
	const update = useMutation(api.people.update);
	function person() {
		return props.person;
	}
	// One error area for the sheet's field list.
	const saveError = createEntityPatch<PersonPatch, Id<"people">>({
		key: () => person()._id,
		write: (id, fields) => update.mutateAsync({ id, ...fields }),
		isOpen: () => props.isOpen(),
	});
	const { patch } = saveError;
	return (
		<div>
			<EmailEditor
				person={person()}
				isOpen={props.isOpen}
				mode={modeOf(props.mode)}
			/>
			<NameRows
				person={person()}
				mode={modeOf(props.mode)}
				patch={patch}
			/>
			<PhoneField
				mode={modeOf(props.mode)}
				value={person().phone}
				resetKey={person()._id}
				onCommit={(value, key) => patch({ phone: value }, key)}
			/>
			<CompanyField
				mode={modeOf(props.mode)}
				value={person().venture?.name}
				resetKey={person()._id}
				onCommit={(value, key) => patch({ ventureName: value }, key)}
			/>
			{/* Hosting stays here — board-managed, not a shared field. Editable
			    where the backend says a host can be set (`canSetHost`); a host
			    someone already has is still shown, read-only. The card modes
			    always show the picker, read-only. */}
			<Show
				when={isReadOnly(modeOf(props.mode)) || person().canSetHost}
				fallback={
					<Show when={isShown(modeOf(props.mode), "hostedById")}>
						<Show when={person().hostName} keyed>
							{(name) => (
								<PropertyRow field={personFields.hostedById}>
									<span>{name}</span>
								</PropertyRow>
							)}
						</Show>
					</Show>
				}
			>
				<HostedByRow
					person={person()}
					isOpen={props.isOpen}
					mode={modeOf(props.mode)}
					names={props.names}
				/>
			</Show>
			<VerticalField
				mode={modeOf(props.mode)}
				value={person().vertical}
				onCommit={(value) => patch({ vertical: value })}
			/>
			<VentureEditor
				person={person()}
				patch={patch}
				mode={modeOf(props.mode)}
			/>
			<InlineError message={saveError.error()} />
		</div>
	);
}

/**
 * The applicant's own answers, editable. Kept beside the read-only version in
 * `VentureDetail` (PersonReadOnly.tsx): the two must offer the same fields, or editing a
 * person silently hides half their profile — which is exactly what happened
 * when the Applications sheet was a separate component from this one.
 */
function VentureEditor(props: {
	person: PersonRow;
	mode: CardMode<PersonField>;
	patch: (
		change: PersonPatch,
		key?: Id<"people">
	) => Promise<Result<unknown, ClientError>>;
}) {
	function venture() {
		return props.person.venture;
	}
	return (
		<>
			<DescriptionRow
				mode={props.mode}
				value={venture()?.description}
				resetKey={props.person._id}
				onCommit={(value, key) =>
					props.patch({ description: value }, key)
				}
			/>
			<PastBuiltField
				mode={props.mode}
				value={venture()?.pastBuilt}
				resetKey={props.person._id}
				onCommit={(value, key) =>
					props.patch({ pastBuilt: value }, key)
				}
			/>
			<WhyJoinField
				mode={props.mode}
				value={venture()?.whyJoin}
				resetKey={props.person._id}
				onCommit={(value, key) => props.patch({ whyJoin: value }, key)}
			/>
			<ProductStageField
				mode={props.mode}
				value={venture()?.productStage}
				resetKey={props.person._id}
				onCommit={(value, key) =>
					props.patch({ productStage: value }, key)
				}
			/>
			<FundingStageField
				mode={props.mode}
				value={venture()?.fundingStage}
				resetKey={props.person._id}
				onCommit={(value, key) =>
					props.patch({ fundingStage: value }, key)
				}
			/>
			<ReferralField
				mode={props.mode}
				value={venture()?.referral}
				resetKey={props.person._id}
				onCommit={(value, key) => props.patch({ referral: value }, key)}
			/>
		</>
	);
}
