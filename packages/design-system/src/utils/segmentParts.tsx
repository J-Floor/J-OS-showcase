import { DateInput } from "@ark-ui/solid/date-input";
import { type JSX, Index, Show } from "solid-js";

import { type CommitDraft } from "./commitDraft.ts";
import { type SegmentDraft, shownText } from "./dateSegments.ts";
import { FieldClearButton } from "./FieldClearButton.tsx";

/**
 * The segment group of a date or time field: one editable segment per
 * machine segment. The segments render through `Index` so they stay
 * reactive. NOT `DateInput.SegmentContext`: it passes each segment snapshot as
 * a function arg, which is non-reactive in Solid, so typed digits never
 * re-render (the value updates but segments stay on the placeholder). Reading
 * the Index accessor inside the `segment` JSX prop keeps it reactive.
 */
export function SegmentGroup(props: {
	ref?: ((element: HTMLDivElement) => void) | undefined;
	class: string;
	segmentClass: string;
	describedBy: string | undefined;
}): JSX.Element {
	return (
		<DateInput.SegmentGroup
			ref={props.ref}
			class={props.class}
			aria-describedby={props.describedBy}
		>
			<DateInput.Context>
				{(api) => (
					<Index each={api().getSegments()}>
						{(segment) => (
							<DateInput.Segment
								class={props.segmentClass}
								segment={segment()}
							/>
						)}
					</Index>
				)}
			</DateInput.Context>
		</DateInput.SegmentGroup>
	);
}

/** The clear button of a segmented field. It shows while the field holds a
 *  value, and never on a required or disabled field. */
export function SegmentClearButton(props: {
	class: string;
	label: string | undefined;
	allowClearing: boolean | undefined;
	shown: SegmentDraft;
	required: boolean | undefined;
	disabled: boolean | undefined;
	onClear: () => void;
}): JSX.Element {
	return (
		<Show when={props.allowClearing}>
			<FieldClearButton
				class={props.class}
				label={props.label}
				isShown={
					shownText(props.shown) !== null &&
					props.required !== true &&
					props.disabled !== true
				}
				onClear={props.onClear}
			/>
		</Show>
	);
}

/** The `aria-describedby` of a segment group: the error text while invalid,
 *  else the helper text when there is one. */
export function segmentDescribedBy(
	isInvalid: boolean,
	helperText: string | undefined,
	ids: { error: string; helper: string }
): string | undefined {
	if (isInvalid) return ids.error;
	return helperText ? ids.helper : undefined;
}

/** A clear press: the field commits null, then the consumer hears it. */
export function clearSegmentField(
	draft: CommitDraft<SegmentDraft, string>,
	onValueChange: ((value: string | null) => void) | undefined
): void {
	draft.commitValue(null);
	onValueChange?.(null);
}
