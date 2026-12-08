import { DateInput, useDateInput } from "@ark-ui/solid/date-input";
import { type DateValue, type Time } from "@internationalized/date";
import { type JSX, createMemo, createUniqueId } from "solid-js";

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
	shownText,
	valueOrNull,
} from "../../utils/dateSegments.ts";
import { type PropsWithDisabling } from "../../utils/disablingProps.ts";
import {
	fieldBoxHandlers,
	splitMakeFieldProps,
} from "../../utils/makeFieldProps.ts";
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

import styles from "./TimePicker.module.scss";
import {
	buildTimeFormatter,
	EPOCH_PLACEHOLDER,
	formatHHMM,
	isWithinWindow,
	parseHHMM,
	timeToValue,
	valueToTime,
} from "./timeValue.ts";

// The field is always displayed 24-hour (h23) regardless of locale; this only
// controls which numeral glyphs render. No public prop for it (not part of
// this component's contract) — fixed to match DatePicker's default.
const LOCALE = "en-GB";

const DEFAULT_OUT_OF_RANGE_TEXT = "This time is outside the allowed range.";

const TIME_PROBLEMS = { required: "Required.", invalid: "Enter a full time." };

export type TimePickerProps<Key = unknown> = PropsWithDisabling<
	Omit<MakeFieldOwnProps, "required"> &
		Pick<MakeFieldProps, "class"> & {
			/** Controlled value as a 24-hour `"HH:MM"` string, or `null` when empty. */
			value?: string | null | undefined;
			/** Fired with the selected time as `"HH:MM"` (or `null` when cleared). */
			onValueChange?: ((value: string | null) => void) | undefined;
			/**
			 * Earliest selectable time (inclusive), as `"HH:MM"`. An out-of-window
			 * entry marks the field invalid rather than being clamped/rejected.
			 */
			minTime?: string | undefined;
			/** Latest selectable time (inclusive), as `"HH:MM"` (see `minTime`). */
			maxTime?: string | undefined;
			/** Changing this drops the draft, so the field shows `value` again.
			 *  A dirty draft is committed first, under the key it began on. */
			resetKey?: Key | undefined;
			/** Shows a button that clears the time while one is set. Hidden on a
			 *  required field. */
			allowClearing?: boolean | undefined;
			/** The clear button's tooltip and accessible name. */
			clearLabel?: string | undefined;
		}
> &
	CommitProps<string, Key>;

const OWN_KEYS = [
	"value",
	"onValueChange",
	"minTime",
	"maxTime",
	"onCommit",
	"resetKey",
	"allowClearing",
	"clearLabel",
] as const satisfies readonly (keyof TimePickerProps)[];

/** The machine's value for a `"HH:MM"` draft. `null` (an empty value) is an
 *  empty array, so a controlled `null` clears the time shown. */
function toControlledValue(value: string | null): DateValue[] {
	const time = value ? parseHHMM(value) : null;
	return time ? [timeToValue(time, "minute")] : [];
}

/** `HH:MM` as a time, or `undefined` for no value or an unparseable one. */
function parseOptionalHHMM(value: string | null | undefined): Time | undefined {
	return value ? (parseHHMM(value) ?? undefined) : undefined;
}

/**
 * Segmented 24-hour `HH:MM` time field: `MakeField` (label/helper/error)
 * wrapping `@ark-ui/solid`'s `DateInput`, restricted to hour+minute segments
 * (no calendar — see `DatePicker` for a date field with one). The public value
 * is a plain `"HH:MM"` string; `@internationalized/date`'s `Time` stays an
 * internal implementation detail (bridged via `timeValue.ts`).
 *
 * Ported from EmboUI's `TimeInput` (React → Solid): no `forwardRef`; segments
 * are rendered via `DateInput.Context` + `Index` (NOT `DateInput.SegmentContext`
 * — see `DatePicker.tsx` for why that isn't reactive in Solid). `min`/`max` are
 * deliberately NOT forwarded to the machine, which would silently clamp an
 * out-of-range entry; instead an out-of-window value marks the field invalid
 * (mirroring EmboUI).
 *
 * Commits: a segment edit changes the draft only, and the draft commits once
 * on blur or Enter; a clear button press commits null; Escape reverts a dirty
 * field. An out-of-window time is never committed: it reverts on blur. The
 * segment rules live in `createSegmentField`.
 */
// oxlint-disable-next-line eslint/max-lines-per-function -- one field's wiring: the label, helper and error ids are shared by MakeField and the date-input machine, so they stay in one function
export function TimePicker<Key = unknown>(
	props: TimePickerProps<Key>
): JSX.Element {
	let controlElement: HTMLDivElement | undefined;
	// MakeField's label names the segment group; the helper or error text
	// describes it.
	const generatedIds = {
		label: createUniqueId(),
		helperText: createUniqueId(),
		errorText: createUniqueId(),
	};
	// A consumer-passed id wins over the generated one.
	function ids() {
		return { ...generatedIds, ...props.ids };
	}

	const [own, rest] = splitArkProps(props, OWN_KEYS);
	const [makeFieldProps] = splitMakeFieldProps(rest);

	const minTime = createMemo(() => parseOptionalHHMM(own.minTime));
	const maxTime = createMemo(() => parseOptionalHHMM(own.maxTime));

	/** A typed time inside the window. An out-of-window time is never committed
	 *  (the field reverts on blur), and an incomplete entry is not a time. */
	function isCommittable(text: SegmentDraft): text is string {
		if (text === INCOMPLETE || text === null) return false;
		const time = parseHHMM(text);
		return time !== null && isWithinWindow(time, minTime(), maxTime());
	}

	function fromDraft(
		current: SegmentDraft
	): string | null | typeof NOT_A_VALUE {
		if (current === null) return null;
		return isCommittable(current) ? current : NOT_A_VALUE;
	}

	const draft = createCommitDraft<SegmentDraft, string, Key>({
		committed: () => valueOrNull(own.value),
		toDraft: (value) => value,
		fromDraft,
		props,
		resetKey: () => props.resetKey,
	});
	const field = createSegmentField({
		draft,
		committed: () => valueOrNull(own.value),
		root: () => controlElement,
		refuses: (text) => {
			const time = parseHHMM(text);
			return time !== null && !isWithinWindow(time, minTime(), maxTime());
		},
		toMachineValue: toControlledValue,
		clearSegments: () => {
			dateInput().clearValue();
		},
	});

	const dateInput = useDateInput(() => ({
		ids: { label: () => ids().label },
		formatter: buildTimeFormatter(LOCALE, "minute"),
		granularity: "minute",
		locale: LOCALE,
		// The machine's default `allSegments` (derived from the formatter by
		// `resolveAllSegments`) unconditionally adds `era: true` on top of
		// whatever the formatter actually renders — even though a time-only
		// formatter never renders an era/year segment, so `era` can never
		// become non-null through editing. Since `isComplete`/`isCleared`
		// (which gate every commit — typing a full time, and clearing one)
		// check ALL of `allSegments`, that phantom `era` requirement means a
		// value could NEVER commit via segment interaction without this
		// override. Passing our own `allSegments` (matching exactly what the
		// formatter renders) is what makes typing/clearing actually commit.
		allSegments: { hour: true, minute: true },
		// Forward disabled so the machine drops segment tabIndex/editing —
		// MakeField/MakeDisablable only blocks pointer events, not keyboard.
		disabled: makeFieldProps.disabled,
		defaultPlaceholderValue: EPOCH_PLACEHOLDER,
		value: field.controlled(),
		onValueChange: (details) => {
			// zag echoes the segments it is redrawing: those are not edits.
			if (field.isReverting()) return;
			const next =
				details.value.length > 0
					? (valueToTime(details.value[0]) ?? null)
					: null;
			const iso = next ? formatHHMM(next) : null;
			draft.edit(iso);
			// Don't pass an out-of-range value to the consumer: the field stays
			// visibly invalid, and the draft reverts on blur. Clearing to null
			// always propagates.
			if (next && !isWithinWindow(next, minTime(), maxTime())) return;
			own.onValueChange?.(iso);
		},
	}));

	// Invalid while the shown time (the draft, else the committed value) is out
	// of the window. It clears with the draft: a revert takes it away.
	const isRangeInvalid = createMemo(() => {
		const text = shownText(draft.shown());
		const time = text ? parseHHMM(text) : null;
		return time ? !isWithinWindow(time, minTime(), maxTime()) : false;
	});
	const isInvalid = createMemo(
		() =>
			Boolean(makeFieldProps.invalid) ||
			isRangeInvalid() ||
			draft.problem() !== null
	);
	const errorText = createMemo(() =>
		isRangeInvalid()
			? (makeFieldProps.errorText ?? DEFAULT_OUT_OF_RANGE_TEXT)
			: problemErrorText(
					draft.problem(),
					TIME_PROBLEMS,
					makeFieldProps.errorText
				)
	);

	function clearValue(): void {
		clearSegmentField(draft, own.onValueChange);
	}

	function focusInput(): void {
		firstEditableSegment(controlElement)?.focus();
	}

	function describedBy(): string | undefined {
		return segmentDescribedBy(isInvalid(), makeFieldProps.helperText, {
			error: ids().errorText,
			helper: ids().helperText,
		});
	}

	return (
		<MakeField
			{...makeFieldProps}
			ids={ids()}
			required={makeFieldProps.required === true}
			invalid={isInvalid()}
			errorText={errorText()}
			onLabelClicked={focusInput}
			focusField={focusInput}
		>
			<DateInput.RootProvider value={dateInput} class={styles.root}>
				<DateInput.Control
					ref={(element) => {
						controlElement = element;
						field.bind(element);
					}}
					class={styles.control}
					data-invalid={isInvalid() ? "true" : undefined}
					{...dirtyDraftAttribute(draft.isDirty())}
					{...fieldBoxHandlers(
						() => firstEditableSegment(controlElement),
						isEditableSegment
					)}
				>
					<Icon class={styles.icon}>{ICONS.time}</Icon>
					<SegmentGroup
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
				</DateInput.Control>
				<DateInput.HiddenInput />
			</DateInput.RootProvider>
		</MakeField>
	);
}
