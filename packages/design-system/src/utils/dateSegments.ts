import { type DateValue } from "@internationalized/date";
import { type Accessor, createMemo, createSignal, onCleanup } from "solid-js";

import { type CommitDraft } from "./commitDraft.ts";

const EDITABLE_SEGMENT = "[data-part=segment][data-editable]";

/** The keys that edit a segment without a beforeinput event. */
const EDITING_KEYS = new Set([
	"Backspace",
	"Delete",
	"ArrowUp",
	"ArrowDown",
	"PageUp",
	"PageDown",
	"Home",
	"End",
]);

/** Whether the element is, or sits inside, an editable date or time segment. */
export function isEditableSegment(element: Element): boolean {
	return element.closest(EDITABLE_SEGMENT) !== null;
}

/**
 * The first editable segment under the element. The separator between
 * segments also carries the segment part but is aria-hidden and not
 * focusable (it has no editable mark), so this skips it.
 */
export function firstEditableSegment(
	container: HTMLElement | undefined
): HTMLElement | undefined {
	return container?.querySelector<HTMLElement>(EDITABLE_SEGMENT) ?? undefined;
}

/** A draft that is not yet a full value: some segments are still empty. */
export const INCOMPLETE: unique symbol = Symbol("an incomplete entry");

/** A segment field's draft: its text, null when cleared, or INCOMPLETE. */
export type SegmentDraft = string | null | typeof INCOMPLETE;

/** The text the machine shows for a draft: INCOMPLETE shows as empty. */
export function shownText(draft: SegmentDraft): string | null {
	return draft === INCOMPLETE ? null : draft;
}

/** A picker's `value` prop as a committed value: an unset or empty value is
 *  null. */
export function valueOrNull(value: string | null | undefined): string | null {
	return value === undefined || value === "" ? null : value;
}

/** Whether an editable segment is empty while another is filled: an entry
 *  the machine does not report as a value. */
function hasPartialSegments(container: HTMLElement | undefined): boolean {
	const segments = [...(container?.querySelectorAll(EDITABLE_SEGMENT) ?? [])];
	const empty = segments.filter((segment) =>
		segment.hasAttribute("data-placeholder-shown")
	).length;
	return empty > 0 && empty < segments.length;
}

type SegmentFieldOptions = {
	draft: CommitDraft<SegmentDraft, string>;
	/** The committed value (the `value` prop), null when empty. */
	committed: () => string | null;
	/** The element that holds the segments. */
	root: () => HTMLElement | undefined;
	/** Reads the segments into the draft before a commit: zag's report can
	 *  miss a typed value that its clamp left equal to the prop. */
	readTyped?: () => void;
	/** A portalled popup of the field (the calendar): focus that moves into
	 *  it is not a leave. */
	popup?: () => HTMLElement | undefined;
	/** Whether a typed text is one the field refuses (an out-of-window time).
	 *  A refused draft reverts on blur, with no message. */
	refuses?: (text: string) => boolean;
	/** The machine's value for the shown text (null when empty). */
	toMachineValue: (text: string | null) => DateValue[];
	/** Empties the machine's segments: the only redraw when the committed
	 *  value is empty, since a controlled empty value changes nothing. */
	clearSegments: () => void;
};

type SegmentField = {
	/** True while a revert redraws the segments: the machine's reports in that
	 *  window are the field's own echoes, and are ignored. */
	isReverting: () => boolean;
	/** The machine's controlled value: the shown text, or empty while a revert
	 *  blanks the segments. */
	controlled: Accessor<DateValue[]>;
	/** A keystroke: the draft becomes dirty, so Escape and blur act on it. */
	touch: () => void;
	/** Commits the draft once the machine has reported its segment edits,
	 *  which it does after the blur. */
	settleSoon: () => void;
	/** Listens on the field's control element. The listeners are native: a
	 *  deletion is read in the capture phase, before the segment's own handler
	 *  (which may stop a Backspace). */
	bind: (element: HTMLElement) => void;
};

/**
 * The segment commit rules of a segmented field, shared by DatePicker and
 * TimePicker: commit once on blur or Enter, revert on Escape, flag an
 * incomplete entry, and redraw the segments on a revert. The machine keeps
 * digits it has not reported and cleared segments; a revert blanks the
 * machine so the committed value draws again. Timers are cleared on cleanup.
 * An unset value is an empty one: the machine's value follows the draft.
 */
// oxlint-disable-next-line eslint/max-lines-per-function -- one segment-commit state machine: its timers, revert and settle rules share one closure
export function createSegmentField(options: SegmentFieldOptions): SegmentField {
	let isReverting = false;
	// Set while the segments are emptied to redraw a revert.
	const [isBlanked, setBlanked] = createSignal(false);
	// Memoized by the shown value: `toMachineValue` mints a fresh DateValue[]
	// each call. Without the memo, an unrelated re-evaluation would hand the
	// machine a new-but-equal array, which it reads as a changed value and
	// resyncs to, reverting whatever the user was typing.
	const controlled = createMemo(() =>
		isBlanked()
			? []
			: options.toMachineValue(shownText(options.draft.shown()))
	);
	const timers = new Set<ReturnType<typeof setTimeout>>();
	function later(run: () => void): void {
		const id = setTimeout(() => {
			timers.delete(id);
			run();
		}, 0);
		timers.add(id);
	}
	onCleanup(() => {
		for (const id of timers) clearTimeout(id);
		timers.clear();
	});

	/** Blanks the segments; returns how to draw the value again. */
	function blank(): (() => void) | undefined {
		if (options.committed() === null) {
			options.clearSegments();
			return undefined;
		}
		setBlanked(true);
		return () => {
			setBlanked(false);
		};
	}

	/** Redraws the segments with the committed value, after a drop or a
	 *  refusal. The machine's echoes of the redraw are not edits. */
	function redrawCommitted(): void {
		isReverting = true;
		const redraw = blank();
		later(() => {
			redraw?.();
			isReverting = false;
		});
	}

	function revertNow(): void {
		options.draft.revert();
		redrawCommitted();
	}

	function partialRevert(): void {
		options.draft.edit(INCOMPLETE);
		const redraw = blank();
		later(() => {
			options.draft.commit();
			redraw?.();
		});
	}

	function settleNow(): void {
		if (hasPartialSegments(options.root())) {
			partialRevert();
			return;
		}
		options.readTyped?.();
		const shown = options.draft.shown();
		if (
			options.draft.isDirty() &&
			shown !== INCOMPLETE &&
			shown !== null &&
			options.refuses?.(shown) === true
		) {
			revertNow();
			return;
		}
		options.draft.commit();
		// A refused draft (a date the month lacks) shows the committed value.
		if (options.draft.problem() !== null) redrawCommitted();
	}

	function settleSoon(): void {
		later(settleNow);
	}

	function touch(): void {
		if (options.draft.isDirty()) return;
		const shown = options.draft.shown();
		if (shown !== INCOMPLETE) options.draft.edit(shown);
	}

	function handleKeyDownCapture(event: KeyboardEvent): void {
		if (EDITING_KEYS.has(event.key)) touch();
	}

	function handleKeyDown(event: KeyboardEvent): void {
		if (event.key === "Enter") {
			settleSoon();
		} else if (event.key === "Escape" && options.draft.isDirty()) {
			revertNow();
		}
	}

	function handleFocusOut(event: FocusEvent): void {
		const next = event.relatedTarget;
		if (
			next instanceof Node &&
			(options.root()?.contains(next) === true ||
				options.popup?.()?.contains(next) === true)
		) {
			return;
		}
		settleSoon();
	}

	return {
		isReverting: () => isReverting,
		controlled,
		touch,
		settleSoon,
		bind(element) {
			element.addEventListener("beforeinput", touch);
			element.addEventListener("keydown", handleKeyDownCapture, true);
			element.addEventListener("keydown", handleKeyDown);
			element.addEventListener("focusout", handleFocusOut);
		},
	};
}
