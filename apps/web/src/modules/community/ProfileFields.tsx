import {
	type CommitResult,
	EditableText,
	MultiSelect,
	NumberInput,
	PropertyRow,
	Select,
} from "@j-os/design-system";
import { For } from "solid-js";

import {
	PHONE_MAX,
	TEXT_MAX,
	VENTURE_NAME_MAX,
} from "../../../convex/lib/validate.ts";
import { OptionSelect } from "../../shared/components/OptionSelect.tsx";
import { ICONS } from "../../shared/icons.ts";
import type {
	FundingStage,
	ProductStage,
	Vertical,
} from "../../shared/venture/options.ts";
import {
	fundingStageOptions,
	productStageOptions,
	verticalOptions,
} from "../../shared/venture/options.ts";

import { personFields } from "./fields.ts";

/** Shared, presentational editors for the venture/profile fields. Each takes a
 * value and an `onCommit`; the caller wires `onCommit` to whichever mutation it
 * owns (board `people.update` in the sheet, `updateOwnProfile` in MyProfile).
 * Extracted so the two editors cannot drift — they must offer the same fields. */

/** A text row: the field's current value (absent until set), the record it
 * shows (`resetKey`) and the commit. A clear commits `null`. */
type TextFieldProps<Key = unknown> = {
	value?: string | null | undefined;
	resetKey?: Key | undefined;
	onCommit: (value: string | null, key: Key | undefined) => CommitResult;
};

export function PhoneField<Key = unknown>(props: TextFieldProps<Key>) {
	return (
		<PropertyRow field={personFields.phone}>
			<EditableText
				label={personFields.phone.label}
				value={props.value}
				maxLength={PHONE_MAX}
				resetKey={props.resetKey}
				onCommit={props.onCommit}
			/>
		</PropertyRow>
	);
}

/** The venture-name row. The board sheet shows it as the roster's Venture
 * field (so it pairs with that column); the member profile passes its own
 * `label`, "Company" — same editor, different surface copy. */
export function CompanyField<Key = unknown>(
	props: TextFieldProps<Key> & { label?: string }
) {
	return (
		<PropertyRow
			{...(props.label === undefined
				? { field: personFields.ventureName }
				: { icon: ICONS.venture, label: props.label })}
		>
			<EditableText
				label={props.label ?? personFields.ventureName.label}
				value={props.value}
				maxLength={VENTURE_NAME_MAX}
				resetKey={props.resetKey}
				onCommit={props.onCommit}
			/>
		</PropertyRow>
	);
}

export function DescriptionRow<Key = unknown>(props: TextFieldProps<Key>) {
	return (
		<PropertyRow field={personFields.description}>
			<EditableText
				label={personFields.description.label}
				multiline
				maxLength={TEXT_MAX}
				value={props.value}
				resetKey={props.resetKey}
				onCommit={props.onCommit}
			/>
		</PropertyRow>
	);
}

export function TeamSizeField<Key = unknown>(props: {
	value?: number | undefined;
	resetKey?: Key | undefined;
	onCommit: (value: number | null, key: Key | undefined) => CommitResult;
}) {
	return (
		<PropertyRow field={personFields.teamSize}>
			<NumberInput
				label={personFields.teamSize.label}
				labelHidden
				min={1}
				value={
					typeof props.value === "number" ? String(props.value) : ""
				}
				{...(props.resetKey === undefined
					? {}
					: { resetKey: props.resetKey })}
				onCommit={props.onCommit}
			/>
		</PropertyRow>
	);
}

/** The verticals. The picks commit once, when the list closes; Escape reverts
 *  them. */
export function VerticalField(props: {
	value?: Vertical[] | undefined;
	onCommit: (values: Vertical[]) => CommitResult;
}) {
	return (
		<PropertyRow icon={ICONS.vertical} label="Verticals">
			<MultiSelect
				label="Verticals"
				labelHidden
				placeholder="Pick one or more"
				value={props.value ?? []}
				values={verticalOptions.map((option) => option.value)}
				onCommit={(values) => props.onCommit([...values])}
			>
				<For each={verticalOptions}>
					{(option) => (
						<Select.Option value={option.value}>
							{option.label}
						</Select.Option>
					)}
				</For>
			</MultiSelect>
		</PropertyRow>
	);
}

export function ProductStageField<Key = unknown>(props: {
	value?: ProductStage | undefined;
	resetKey?: Key | undefined;
	onCommit: (
		stage: ProductStage | null,
		key: Key | undefined
	) => CommitResult;
}) {
	return (
		<PropertyRow field={personFields.productStage}>
			<OptionSelect
				label={personFields.productStage.label}
				labelHidden
				placeholder="Pick one"
				allowClearing
				options={productStageOptions}
				value={props.value}
				{...(props.resetKey === undefined
					? {}
					: { resetKey: props.resetKey })}
				onCommit={props.onCommit}
			/>
		</PropertyRow>
	);
}

export function FundingStageField<Key = unknown>(props: {
	value?: FundingStage | undefined;
	resetKey?: Key | undefined;
	onCommit: (
		stage: FundingStage | null,
		key: Key | undefined
	) => CommitResult;
}) {
	return (
		<PropertyRow field={personFields.fundingStage}>
			<OptionSelect
				label={personFields.fundingStage.label}
				labelHidden
				placeholder="Pick one"
				allowClearing
				options={fundingStageOptions}
				value={props.value}
				{...(props.resetKey === undefined
					? {}
					: { resetKey: props.resetKey })}
				onCommit={props.onCommit}
			/>
		</PropertyRow>
	);
}

export function WhyJoinField<Key = unknown>(props: TextFieldProps<Key>) {
	return (
		<PropertyRow field={personFields.whyJoin}>
			<EditableText
				label={personFields.whyJoin.label}
				multiline
				value={props.value}
				resetKey={props.resetKey}
				onCommit={props.onCommit}
			/>
		</PropertyRow>
	);
}

export function PastBuiltField<Key = unknown>(props: TextFieldProps<Key>) {
	return (
		<PropertyRow field={personFields.pastBuilt}>
			<EditableText
				label={personFields.pastBuilt.label}
				multiline
				value={props.value}
				resetKey={props.resetKey}
				onCommit={props.onCommit}
			/>
		</PropertyRow>
	);
}

export function ReferralField<Key = unknown>(props: TextFieldProps<Key>) {
	return (
		<PropertyRow field={personFields.referral}>
			<EditableText
				label={personFields.referral.label}
				value={props.value}
				resetKey={props.resetKey}
				onCommit={props.onCommit}
			/>
		</PropertyRow>
	);
}
