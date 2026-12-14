import {
	type CommitResult,
	EditableText,
	type FieldDefinition,
	MultiSelect,
	NumberInput,
	Select,
} from "@j-os/design-system";
import { For, type JSX, Show } from "solid-js";

import {
	PHONE_MAX,
	TEXT_MAX,
	VENTURE_NAME_MAX,
} from "../../../convex/lib/validate.ts";
import { OptionSelect } from "../../shared/components/OptionSelect.tsx";
import {
	type CardMode,
	ModeRow,
	type RowTitle,
} from "../../shared/entity/cardMode.tsx";
import { ICONS } from "../../shared/icons.ts";
import { LinkifiedText } from "../../shared/links/LinkifiedText.tsx";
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
import {
	AnswerText,
	FundingStageText,
	ProductStageText,
	VerticalsText,
} from "./sheets/PersonReadOnly.tsx";

/** Every field a person's rows show, by its record name (the server's key). */
export type PersonField =
	| "firstName"
	| "lastName"
	| "email"
	| "phone"
	| "vertical"
	| "ventureName"
	| "description"
	| "whyJoin"
	| "pastBuilt"
	| "referral"
	| "teamSize"
	| "productStage"
	| "fundingStage"
	| "tier"
	| "stage"
	| "accessUntil"
	| "hostedById"
	| "boardStep";

/** Shared, presentational editors for the venture/profile fields. Each takes a
 * value and an `onCommit`; the caller wires `onCommit` to whichever mutation it
 * owns (board `people.update` in the sheet, `updateOwnProfile` in MyProfile).
 * Extracted so the two editors cannot drift — they must offer the same fields. */

/** A text row: the field's current value (absent until set), the record it
 * shows (`resetKey`) and the commit. A clear commits `null`. */
type TextFieldProps<Key = unknown> = {
	value?: string | null | undefined;
	resetKey?: Key | undefined;
	mode?: CardMode<PersonField> | undefined;
	onCommit: (value: string | null, key: Key | undefined) => CommitResult;
};

/** A read-only value's text, as the sheet shows it: the display, or "—" when the record holds none. */
function ReadText(props: {
	value: string | null | undefined;
	display: (text: string) => JSX.Element;
}): JSX.Element {
	return (
		<Show when={props.value} keyed fallback={<span>—</span>}>
			{(text) => props.display(text)}
		</Show>
	);
}

/** A text row over one profile field: the control, or in read and cli the sheet's text for it. */
function TextRow<Key>(
	props: TextFieldProps<Key> & {
		name: PersonField;
		field: FieldDefinition;
		/** The row's title when it is not the field's own (the member profile's "Company"). */
		title?: RowTitle;
		label: string;
		maxLength?: number;
		multiline?: boolean;
		required?: boolean;
		/** The sheet's text for the value, in the read-only modes. */
		display?: (text: string) => JSX.Element;
	}
): JSX.Element {
	return (
		<ModeRow<PersonField, string | null | undefined, Key>
			mode={props.mode}
			name={props.name}
			title={props.title ?? { field: props.field }}
			field={{
				value: () => props.value,
				commit: (value, key) => props.onCommit(value ?? null, key),
			}}
		>
			{(field, isLocked) => (
				<Show
					when={isLocked}
					fallback={
						<EditableText
							label={props.label}
							multiline={props.multiline}
							value={field.value()}
							maxLength={props.maxLength}
							required={props.required}
							resetKey={props.resetKey}
							onCommit={props.onCommit}
						/>
					}
				>
					<ReadText
						value={field.value()}
						display={
							props.display ?? ((text) => <span>{text}</span>)
						}
					/>
				</Show>
			)}
		</ModeRow>
	);
}

export function PhoneField<Key = unknown>(props: TextFieldProps<Key>) {
	return (
		<TextRow
			{...props}
			name="phone"
			field={personFields.phone}
			label={personFields.phone.label}
			maxLength={PHONE_MAX}
		/>
	);
}

/** The venture-name row. The board sheet shows it as the roster's Venture
 * field (so it pairs with that column); the member profile passes its own
 * `label`, "Company" — same editor, different surface copy. */
export function CompanyField<Key = unknown>(
	props: TextFieldProps<Key> & { label?: string }
) {
	return (
		<TextRow
			{...props}
			name="ventureName"
			field={personFields.ventureName}
			// The board sheet titles it as the roster's Venture field; the member profile passes "Company".
			title={
				props.label === undefined
					? { field: personFields.ventureName }
					: { icon: ICONS.venture, label: props.label }
			}
			label={props.label ?? personFields.ventureName.label}
			maxLength={VENTURE_NAME_MAX}
		/>
	);
}

export function DescriptionRow<Key = unknown>(props: TextFieldProps<Key>) {
	return (
		<TextRow
			{...props}
			name="description"
			field={personFields.description}
			label={personFields.description.label}
			multiline
			maxLength={TEXT_MAX}
			display={(text) => <AnswerText text={text} />}
		/>
	);
}

export function TeamSizeField<Key = unknown>(props: {
	value?: number | undefined;
	resetKey?: Key | undefined;
	mode?: CardMode<PersonField> | undefined;
	onCommit: (value: number | null, key: Key | undefined) => CommitResult;
}) {
	return (
		<ModeRow<PersonField, number | undefined, Key>
			mode={props.mode}
			name="teamSize"
			title={{ field: personFields.teamSize }}
			field={{
				value: () => props.value,
				commit: (value, key) => props.onCommit(value ?? null, key),
			}}
		>
			{(field, isLocked) => (
				<Show
					when={isLocked}
					fallback={
						<NumberInput
							label={personFields.teamSize.label}
							labelHidden
							min={1}
							value={
								typeof field.value() === "number"
									? String(field.value())
									: ""
							}
							{...(props.resetKey === undefined
								? {}
								: { resetKey: props.resetKey })}
							onCommit={props.onCommit}
						/>
					}
				>
					<ReadText
						value={
							typeof field.value() === "number"
								? String(field.value())
								: undefined
						}
						display={(text) => <span>{text}</span>}
					/>
				</Show>
			)}
		</ModeRow>
	);
}

/** The verticals. The picks commit once, when the list closes; Escape reverts
 *  them. */
export function VerticalField(props: {
	value?: Vertical[] | undefined;
	mode?: CardMode<PersonField> | undefined;
	onCommit: (values: Vertical[]) => CommitResult;
}) {
	return (
		<ModeRow<PersonField, Vertical[] | undefined>
			mode={props.mode}
			name="vertical"
			title={{ icon: ICONS.vertical, label: "Verticals" }}
			field={{
				value: () => props.value,
				commit: (values) => props.onCommit(values ?? []),
			}}
		>
			{(field, isLocked) => (
				<Show
					when={!isLocked}
					fallback={<VerticalsText vertical={field.value()} />}
				>
					<MultiSelect
						label="Verticals"
						labelHidden
						placeholder="Pick one or more"
						value={field.value() ?? []}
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
				</Show>
			)}
		</ModeRow>
	);
}

export function ProductStageField<Key = unknown>(props: {
	value?: ProductStage | undefined;
	resetKey?: Key | undefined;
	mode?: CardMode<PersonField> | undefined;
	onCommit: (
		stage: ProductStage | null,
		key: Key | undefined
	) => CommitResult;
}) {
	return (
		<ModeRow<PersonField, ProductStage | undefined, Key>
			mode={props.mode}
			name="productStage"
			title={{ field: personFields.productStage }}
			field={{
				value: () => props.value,
				commit: (value, key) => props.onCommit(value ?? null, key),
			}}
		>
			{(field, isLocked) => (
				<Show
					when={!isLocked}
					fallback={<ProductStageText stage={field.value()} />}
				>
					<OptionSelect
						label={personFields.productStage.label}
						labelHidden
						placeholder="Pick one"
						allowClearing
						options={productStageOptions}
						value={field.value()}
						{...(props.resetKey === undefined
							? {}
							: { resetKey: props.resetKey })}
						onCommit={props.onCommit}
					/>
				</Show>
			)}
		</ModeRow>
	);
}

export function FundingStageField<Key = unknown>(props: {
	value?: FundingStage | undefined;
	resetKey?: Key | undefined;
	mode?: CardMode<PersonField> | undefined;
	onCommit: (
		stage: FundingStage | null,
		key: Key | undefined
	) => CommitResult;
}) {
	return (
		<ModeRow<PersonField, FundingStage | undefined, Key>
			mode={props.mode}
			name="fundingStage"
			title={{ field: personFields.fundingStage }}
			field={{
				value: () => props.value,
				commit: (value, key) => props.onCommit(value ?? null, key),
			}}
		>
			{(field, isLocked) => (
				<Show
					when={!isLocked}
					fallback={<FundingStageText stage={field.value()} />}
				>
					<OptionSelect
						label={personFields.fundingStage.label}
						labelHidden
						placeholder="Pick one"
						allowClearing
						options={fundingStageOptions}
						value={field.value()}
						{...(props.resetKey === undefined
							? {}
							: { resetKey: props.resetKey })}
						onCommit={props.onCommit}
					/>
				</Show>
			)}
		</ModeRow>
	);
}

export function WhyJoinField<Key = unknown>(props: TextFieldProps<Key>) {
	return (
		<TextRow
			{...props}
			name="whyJoin"
			field={personFields.whyJoin}
			label={personFields.whyJoin.label}
			multiline
			display={(text) => <AnswerText text={text} />}
		/>
	);
}

export function PastBuiltField<Key = unknown>(props: TextFieldProps<Key>) {
	return (
		<TextRow
			{...props}
			name="pastBuilt"
			field={personFields.pastBuilt}
			label={personFields.pastBuilt.label}
			multiline
			display={(text) => <AnswerText text={text} />}
		/>
	);
}

export function ReferralField<Key = unknown>(props: TextFieldProps<Key>) {
	return (
		<TextRow
			{...props}
			name="referral"
			field={personFields.referral}
			label={personFields.referral.label}
			display={(text) => <LinkifiedText text={text} />}
		/>
	);
}
