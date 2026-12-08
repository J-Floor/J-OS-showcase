import { EditableText, PropertyRow } from "@j-os/design-system";
import { useMutation } from "convex-solidjs";
import type { FunctionArgs } from "convex/server";
import type { Result } from "neverthrow";
import { type Accessor, Show } from "solid-js";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { PersonRow } from "../../../../convex/people.ts";
import type { ClientError } from "../../../lib/call.ts";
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
	ProductStageField,
	ReferralField,
	VerticalField,
	WhyJoinField,
} from "../ProfileFields.tsx";

/** The fields one edit changes: `people.update`'s arguments bar the id. */
export type PersonPatch = Omit<FunctionArgs<typeof api.people.update>, "id">;

/** The email row. An email edit saves at once; a refused change shows its
 * reason beside the field, under the row it was made for. */
function EmailEditor(props: { person: PersonRow; isOpen: Accessor<boolean> }) {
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
			<PropertyRow field={personFields.email}>
				<EditableText
					label={personFields.email.label}
					value={person().email}
					required
					resetKey={person()._id}
					onCommit={(value, key) =>
						email.patch({ email: value }, key)
					}
				/>
			</PropertyRow>
			<InlineError message={email.error()} />
		</>
	);
}

/** A guest's host, re-picked here. The write is `people.setHost`, not
 *  `people.update`, so the row has its own save; a refusal shows beside it. */
function HostedByRow(props: { person: PersonRow; isOpen: Accessor<boolean> }) {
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
			<PropertyRow field={personFields.hostedById}>
				<HostSelect
					value={props.person.hostedById}
					legacyHost={props.person.hostedBy}
					resetKey={props.person._id}
					onCommit={(hostedById, key) =>
						host.patch({ hostedById }, key)
					}
				/>
			</PropertyRow>
			<InlineError message={host.error()} />
		</>
	);
}

/** Editable field list; saves each field via `people.update` on blur/change,
 * reporting to the sheet's save status. Mounted only in edit mode (so the
 * read-only view needs no Convex mutation). `isOpen`: the sheet is open, so
 * a save failing once it closed toasts. */
export function EditableDetail(props: {
	person: PersonRow;
	isOpen: Accessor<boolean>;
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
			<EmailEditor person={person()} isOpen={props.isOpen} />
			<PropertyRow icon={ICONS.name} label="First name">
				<EditableText
					label={personFields.firstName.label}
					value={person().firstName}
					required
					resetKey={person()._id}
					onCommit={(value, key) => patch({ firstName: value }, key)}
				/>
			</PropertyRow>
			<PropertyRow icon={ICONS.name} label="Last name">
				<EditableText
					label={personFields.lastName.label}
					value={person().lastName}
					required
					resetKey={person()._id}
					onCommit={(value, key) => patch({ lastName: value }, key)}
				/>
			</PropertyRow>
			<PhoneField
				value={person().phone}
				resetKey={person()._id}
				onCommit={(value, key) => patch({ phone: value }, key)}
			/>
			<CompanyField
				value={person().venture?.name}
				resetKey={person()._id}
				onCommit={(value, key) => patch({ ventureName: value }, key)}
			/>
			{/* Hosting stays here — board-managed, not a shared field. Editable
			    where the backend says a host can be set (`canSetHost`); a host
			    someone already has is still shown, read-only. */}
			<Show
				when={person().canSetHost}
				fallback={
					<Show when={person().hostName} keyed>
						{(name) => (
							<PropertyRow field={personFields.hostedById}>
								<span>{name}</span>
							</PropertyRow>
						)}
					</Show>
				}
			>
				<HostedByRow person={person()} isOpen={props.isOpen} />
			</Show>
			<VerticalField
				value={person().vertical}
				onCommit={(value) => patch({ vertical: value })}
			/>
			<VentureEditor person={person()} patch={patch} />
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
				value={venture()?.description}
				resetKey={props.person._id}
				onCommit={(value, key) =>
					props.patch({ description: value }, key)
				}
			/>
			<PastBuiltField
				value={venture()?.pastBuilt}
				resetKey={props.person._id}
				onCommit={(value, key) =>
					props.patch({ pastBuilt: value }, key)
				}
			/>
			<WhyJoinField
				value={venture()?.whyJoin}
				resetKey={props.person._id}
				onCommit={(value, key) => props.patch({ whyJoin: value }, key)}
			/>
			<ProductStageField
				value={venture()?.productStage}
				resetKey={props.person._id}
				onCommit={(value, key) =>
					props.patch({ productStage: value }, key)
				}
			/>
			<FundingStageField
				value={venture()?.fundingStage}
				resetKey={props.person._id}
				onCommit={(value, key) =>
					props.patch({ fundingStage: value }, key)
				}
			/>
			<ReferralField
				value={venture()?.referral}
				resetKey={props.person._id}
				onCommit={(value, key) => props.patch({ referral: value }, key)}
			/>
		</>
	);
}
