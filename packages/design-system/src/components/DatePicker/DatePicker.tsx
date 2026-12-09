import { DateInput, useDateInput } from "@ark-ui/solid/date-input";
import {
	DatePicker as ArkDatePicker,
	type DateValue,
	parseDate,
	useDatePicker,
	type UseDatePickerProps,
} from "@ark-ui/solid/date-picker";
import { CalendarDate } from "@internationalized/date";
import { type Accessor, type JSX, createMemo, createUniqueId } from "solid-js";

import { ICONS } from "../../icons.ts";
import {
	type CommitProps,
	createCommitDraft,
	dirtyDraftAttribute,
	NOT_A_VALUE,
} from "../../utils/commitDraft.ts";
import { problemErrorText } from "../../utils/commitProblem.ts";
import {
	createSegmentField,
	firstEditableSegment,
	INCOMPLETE,
	isEditableSegment,
	type SegmentDraft,
	valueOrNull,
} from "../../utils/dateSegments.ts";
import { type PropsWithDisabling } from "../../utils/disablingProps.ts";
import {
	fieldBoxHandlers,
	splitMakeFieldProps,
} from "../../utils/makeFieldProps.ts";
import { type WithPartClasses } from "../../utils/partStyling.ts";
import {
	clearSegmentField,
	SegmentClearButton,
	SegmentGroup,
	segmentDescribedBy,
} from "../../utils/segmentParts.tsx";
import { splitArkProps } from "../../utils/splitArkProps.ts";
import type { MakeFieldOwnProps } from "../../utils/types.ts";
import { Icon } from "../Icon/Icon.tsx";
import { MakeField, type MakeFieldProps } from "../MakeField/MakeField.tsx";

import styles from "./DatePicker.module.scss";
import { CalendarPopover } from "./DatePickerCalendar.tsx";

const DEFAULT_LOCALE = "en-GB";
const ISO_YEAR_LENGTH = 4;
const ISO_PART_LENGTH = 2;

/**
 * The MakeField props (label, helper/error text, invalid, required, the
 * disabling set) plus every ark `UseDatePickerProps` option, with these
 * exceptions that the wrapper owns:
 *
 * - `value` and `onValueChange`: replaced by ISO `YYYY-MM-DD` string
 *   convenience props (ark uses `DateValue[]`).
 * - `open` / `onOpenChange`: the picker manages its own open state so that
 *   outside-click dismissal works without extra wiring; exposing these would
 *   conflict with that internal management.
 * - the field semantics (`disabled`, `invalid`, `required`, `readOnly`, `ids`)
 *   come from the MakeField side and are handed to both machines.
 *
 * `locale` keeps ark's type and defaults to `en-GB` (day/month/year).
 */
export type DatePickerProps<Key = unknown> = PropsWithDisabling<
	Omit<MakeFieldOwnProps, "ids" | "required"> &
		Pick<MakeFieldProps, "class"> &
		Omit<
			UseDatePickerProps,
			| "value"
			| "onValueChange"
			| "open"
			| "onOpenChange"
			| "disabled"
			| "invalid"
			| "required"
			| "readOnly"
		> & {
			/** Controlled selected date as an ISO `YYYY-MM-DD` string (or
			 *  null/undefined for empty). Kept in sync with the segmented
			 *  input + calendar. */
			value?: string | null | undefined;
			/** Fired with the selected date as an ISO `YYYY-MM-DD` string (or
			 *  null when cleared). For create forms: a segment edit reports
			 *  here as it is applied, before it commits. */
			onValueChange?: ((value: string | null) => void) | undefined;
			/** Earliest selectable date as an ISO `YYYY-MM-DD` string.
			 *  Convenience over ark's `min` (which takes a `DateValue`);
			 *  earlier dates are disabled in the calendar and rejected by the
			 *  segmented input. */
			minIso?: string | undefined;
			/** Latest selectable date as an ISO `YYYY-MM-DD` string (see
			 *  `minIso`). */
			maxIso?: string | undefined;
			/** Changing this drops the draft, so the field shows `value` again.
			 *  A dirty draft is committed first, under the key it began on. */
			resetKey?: Key | undefined;
			/** Shows a button that clears the date while one is set. Hidden
			 *  on a required field. */
			allowClearing?: boolean | undefined;
			/** The clear button's tooltip and accessible name. */
			clearLabel?: string | undefined;
		} & WithPartClasses<
			| "label"
			| "helperText"
			| "errorText"
			| "requiredIndicator"
			| "content"
			| "positioner"
		>
> &
	CommitProps<string, Key>;

/** Props that belong to this wrapper, not forwarded to the ark machine. */
const OWN_KEYS = [
	"locale",
	"value",
	"onValueChange",
	"minIso",
	"maxIso",
	"onCommit",
	"resetKey",
	"allowClearing",
	"clearLabel",
] as const satisfies readonly (keyof DatePickerProps)[];

const DATE_PROBLEMS = {
	required: "Required.",
	invalid: "Enter a full date.",
};

/** The machine's value for a shown ISO date: an empty list when there is none. */
function machineValue(iso: string | null): DateValue[] {
	return iso ? [parseDate(iso)] : [];
}

/** Whether an ISO date names a day its month has: 31 November does not. The
 *  date parser throws on such a day, so the month's length is read instead. */
function isRealDate(iso: string): boolean {
	const [year = 0, month = 1, day = 0] = iso.split("-").map(Number);
	const firstOfMonth = new CalendarDate(year, month, 1);
	return (
		day >= 1 && day <= firstOfMonth.calendar.getDaysInMonth(firstOfMonth)
	);
}

/** The ISO date the segments spell as typed, with no clamping. Null while a
 *  segment is empty. */
function typedIso(
	segments: readonly {
		readonly type: string;
		readonly value?: number | undefined;
	}[]
): string | null {
	function part(type: string): number | undefined {
		return segments.find((segment) => segment.type === type)?.value;
	}
	// zag keeps an empty segment as null, so a non-number is no part.
	const [year, month, day] = ["year", "month", "day"].map((type) =>
		part(type)
	);
	if (
		typeof year !== "number" ||
		typeof month !== "number" ||
		typeof day !== "number"
	) {
		return null;
	}
	return [
		String(year).padStart(ISO_YEAR_LENGTH, "0"),
		String(month).padStart(ISO_PART_LENGTH, "0"),
		String(day).padStart(ISO_PART_LENGTH, "0"),
	].join("-");
}

/** An ISO date held inside `minIso` and `maxIso`: the bounds clamp it, as the
 *  calendar does on blur. ISO dates order as strings. */
function clampIso(
	iso: string,
	min: string | undefined,
	max: string | undefined
): string {
	if (min !== undefined && iso < min) return min;
	if (max !== undefined && iso > max) return max;
	return iso;
}

/** The ISO date a segment edit reports. zag clamps a day to its month, and a
 *  paste or a `minIso` clamp reports before its segments redraw, so the
 *  segments are read only when they hold a date the month lacks. */
function reportedIso(
	value: readonly DateValue[],
	segments: Parameters<typeof typedIso>[0]
): string | null {
	const typed = value.length === 0 ? null : typedIso(segments);
	if (typed !== null && !isRealDate(typed)) return typed;
	return value.at(0)?.toString() ?? null;
}

/** The machine value for the shown text. A date the month lacks keeps the
 *  machine's last value: the segments keep the typed day while the month is
 *  still being typed, and the draft refuses the date on commit. */
function createMachineValue(): (iso: string | null) => DateValue[] {
	let held: DateValue[] = [];
	return (iso) => {
		if (iso === null || isRealDate(iso)) held = machineValue(iso);
		return held;
	};
}

/**
 * An optional ISO `YYYY-MM-DD` prop parsed to a date, memoized so its
 * identity is stable across renders. Parsing inline in the reactive machine
 * config would mint a fresh DateValue every render, which the date-picker
 * machine reads as a changed `min`/`max` and resets its internal state on:
 * that silently breaks calendar-cell selection (clicks never commit), while
 * the segmented input still works.
 */
function createIsoDate(
	iso: () => string | undefined
): Accessor<DateValue | undefined> {
	const date = createMemo(() => {
		const value = iso();
		return value ? parseDate(value) : undefined;
	});
	return date;
}

/** The draft and commit rules of the field, on `createCommitDraft`. */
function createDateDraft<Key>(
	props: DatePickerProps<Key>,
	committed: () => string | null
) {
	return createCommitDraft<SegmentDraft, string, Key>({
		committed,
		toDraft: (value) => value,
		fromDraft: (current) =>
			current === INCOMPLETE || (current !== null && !isRealDate(current))
				? NOT_A_VALUE
				: current,
		props,
		resetKey: () => props.resetKey,
	});
}

/**
 * Date field combining a segmented date input (type the date directly) with a
 * calendar popover (pick it visually), inside `MakeField` (label, helper and
 * error text, invalid, required, disabled reason). Wired exactly per ark's
 * "date input with date picker" pattern: the `DatePicker` machine is the
 * single source of truth and the `DateInput` machine mirrors its value and
 * writes back through `setValue`, so the two never fight over a controlled
 * value (which is what broke a naive two-Root version). Defaults to a
 * European (day/month/year) format. Built and styled from scratch (no embo
 * equivalent).
 *
 * Neither machine reads Field's context, so `disabled`/`invalid`/`required`/
 * `readOnly` are handed to both: the MakeField dim alone only blocks the
 * pointer. The calendar stays mounted once opened (`lazyMount` without
 * `unmountOnExit`) so it animates out.
 *
 * Commits: a segment edit changes the draft only, and the draft commits once
 * on blur or Enter; a calendar pick commits at once; Escape reverts a dirty
 * field; a clear button press commits null. The segment rules live in
 * `createSegmentField`.
 */
// oxlint-disable-next-line eslint/max-lines-per-function -- one field's wiring: the label, helper and error ids are shared by MakeField and both machines, so they stay in one function
export function DatePicker<Key = unknown>(
	props: DatePickerProps<Key>
): JSX.Element {
	let segmentGroupElement: HTMLDivElement | undefined;
	let contentElement: HTMLElement | undefined;
	// MakeField's label names the segment group, so both machines share it.
	const labelId = createUniqueId();
	const helperId = createUniqueId();
	const errorId = createUniqueId();

	const [own, rest] = splitArkProps(props, OWN_KEYS);
	const [makeFieldProps, arkProps] = splitMakeFieldProps(rest);
	function locale(): string {
		return own.locale ?? DEFAULT_LOCALE;
	}

	const minDate = createIsoDate(() => own.minIso);
	const maxDate = createIsoDate(() => own.maxIso);

	const draft = createDateDraft(props, () => valueOrNull(own.value));

	const field = createSegmentField({
		draft,
		committed: () => valueOrNull(own.value),
		root: () => segmentGroupElement,
		popup: () => contentElement,
		toMachineValue: createMachineValue(),
		readTyped: () => {
			const typed = typedIso(dateInput().getSegments());
			if (typed === null) return;
			const next = isRealDate(typed)
				? clampIso(typed, own.minIso, own.maxIso)
				: typed;
			if (next !== draft.shown()) draft.edit(next);
		},
		clearSegments: () => {
			dateInput().clearValue();
		},
	});

	function isInvalid(): boolean {
		return makeFieldProps.invalid === true || draft.problem() !== null;
	}

	/** Wired per ark's "date input with date picker": the DatePicker machine owns
	 *  the value (controlled by the draft) and the DateInput segments mirror it
	 *  (`value: datePicker().value`). The picker manages its own open state, so
	 *  outside-click dismissal works without extra wiring. */
	const datePicker = useDatePicker(() => ({
		...arkProps,
		locale: locale(),
		min: minDate() ?? arkProps.min,
		max: maxDate() ?? arkProps.max,
		disabled: makeFieldProps.disabled,
		invalid: makeFieldProps.invalid,
		required: makeFieldProps.required,
		value: field.controlled(),
		// Only a calendar pick reaches here: the machine reports nothing for a
		// segment edit, which the DateInput below applies to the draft.
		onValueChange(details) {
			// Emit ISO (YYYY-MM-DD) from the DateValue, not the localized display
			// string, so a downstream ISO parser reads it correctly.
			const iso = details.value[0]?.toString() ?? null;
			draft.commitValue(iso);
			own.onValueChange?.(iso);
		},
	}));
	const dateInput = useDateInput(() => ({
		ids: { label: () => labelId },
		locale: locale(),
		name: arkProps.name,
		disabled: makeFieldProps.disabled,
		invalid: makeFieldProps.invalid,
		required: makeFieldProps.required,
		readOnly: arkProps.readOnly,
		value: datePicker().value,
		onValueChange(details) {
			// zag echoes the segments it is redrawing: those are not edits.
			if (field.isReverting()) return;
			const iso = reportedIso(details.value, dateInput().getSegments());
			draft.edit(iso);
			own.onValueChange?.(iso);
		},
	}));

	function clearValue(): void {
		clearSegmentField(draft, own.onValueChange);
	}

	function focusFirstSegment(): void {
		firstEditableSegment(segmentGroupElement)?.focus();
	}

	function describedBy(): string | undefined {
		return segmentDescribedBy(isInvalid(), makeFieldProps.helperText, {
			error: errorId,
			helper: helperId,
		});
	}

	return (
		<MakeField
			{...makeFieldProps}
			ids={{ label: labelId, helperText: helperId, errorText: errorId }}
			required={makeFieldProps.required === true}
			invalid={isInvalid()}
			errorText={problemErrorText(
				draft.problem(),
				DATE_PROBLEMS,
				makeFieldProps.errorText
			)}
			onLabelClicked={focusFirstSegment}
			focusField={focusFirstSegment}
		>
			<DateInput.RootProvider class={styles.root} value={dateInput}>
				<DateInput.Control class={styles.control}>
					<ArkDatePicker.RootProvider
						class={styles.pickerRoot}
						value={datePicker}
						lazyMount
					>
						<ArkDatePicker.Control
							class={styles.pickerControl}
							ref={(element) => {
								field.bind(element);
							}}
							{...fieldBoxHandlers(
								() => firstEditableSegment(segmentGroupElement),
								isEditableSegment
							)}
							{...dirtyDraftAttribute(draft.isDirty())}
							data-invalid={isInvalid() ? "true" : undefined}
						>
							<SegmentGroup
								ref={(element) => {
									segmentGroupElement = element;
								}}
								class={styles.segmentGroup}
								segmentClass={styles.segment}
								describedBy={describedBy()}
							/>
							<SegmentClearButton
								class={styles.clearTrigger}
								label={own.clearLabel}
								allowClearing={own.allowClearing}
								shown={draft.shown()}
								required={makeFieldProps.required}
								disabled={makeFieldProps.disabled}
								onClear={clearValue}
							/>
							<ArkDatePicker.Trigger class={styles.trigger}>
								<Icon>{ICONS.datePicker}</Icon>
							</ArkDatePicker.Trigger>
						</ArkDatePicker.Control>
						<CalendarPopover
							classOverride={props.classOverride}
							setContent={(element) => {
								contentElement = element;
							}}
						/>
					</ArkDatePicker.RootProvider>
				</DateInput.Control>
				<DateInput.HiddenInput />
			</DateInput.RootProvider>
		</MakeField>
	);
}
