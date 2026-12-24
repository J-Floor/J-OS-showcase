import type { SheetBox } from "../submissionMachine.ts";

type Size = { width: number; height: number };

/** How tall a folded letter is for its width: a long envelope's shape. */
const FOLDED_RATIO = 0.52;
const FEWEST_PANELS = 2;
/**
 * The most panels a letter folds into. A longer sheet gets taller panels, not
 * more of them: each panel draws a whole copy of the letter.
 */
const MOST_PANELS = 10;
/** How much of the envelope the folded letter fills. */
const FILLS_WIDTH = 0.9;
const FILLS_HEIGHT = 0.78;
/** Where the letter rests in the envelope, and waits above it. */
const INSIDE = 0.14;
const ABOVE = -0.8;
/**
 * The envelope waits this far below its place until it turns over, as a share
 * of its height. FoldingLetter.module.scss takes it as --lowered.
 */
export const LOWERED = 0.42;
const VIEWPORT_MARGIN = 24;
/**
 * When the first fold starts, and how long all the folds take, in milliseconds.
 * The travel keyframe in FoldingLetter.module.scss writes these as percentages
 * of the turn's length (TURN_MS in FoldingLetter.tsx): change them together.
 */
const FOLDING_STARTS_MS = 800;
const FOLDING_TAKES_MS = 1140;
/** Panels overlap by this much, so no line of background shows between them. */
const OVERLAP = 1;

type FoldPanel = {
	top: number;
	/** When this panel starts to turn up, and for how long. */
	startsAt: number;
	lasts: number;
	/** When its writing is out of sight. */
	hidesAt: number;
	/** Whether the next fold covers it; the last two panels stay. */
	leaves: boolean;
	folds: boolean;
};

export type Fold = {
	sheet: Size;
	panelHeight: number;
	panels: FoldPanel[];
	/** The sheet's transform at each stop, relative to the envelope. */
	stops: { start: string; whole: string; above: string; inside: string };
};

function stop(left: number, top: number, scale: number): string {
	return `translate(${left}px, ${top}px) scale(${scale})`;
}

function hasSize(box: Size): boolean {
	return box.width > 0 && box.height > 0;
}

/**
 * The way a sheet at `sheet` folds into the envelope at `envelope`. It turns
 * up from the bottom, one panel over the next, so a longer letter (or a phone)
 * takes more folds, up to MOST_PANELS. The first stop is the sheet exactly
 * where it is.
 *
 * The caller passes:
 * - `viewport.width`: `document.documentElement.clientWidth`, the page width
 *   without the scrollbar. `viewport.height` is `window.innerHeight`.
 * - `envelope`: the envelope's resting box, measured with the page scrolled to
 *   the top.
 *
 * Returns `undefined` when the sheet or the envelope has no size, as a test DOM
 * or a page not yet laid out measures them.
 */
export function foldLetter(
	sheet: SheetBox,
	envelope: SheetBox,
	viewport: Size
): Fold | undefined {
	if (!hasSize(sheet) || !hasSize(envelope)) return undefined;

	const count = Math.min(
		MOST_PANELS,
		Math.max(
			FEWEST_PANELS,
			Math.round(sheet.height / (sheet.width * FOLDED_RATIO))
		)
	);
	const panelHeight = sheet.height / count;
	const lowered = envelope.height * LOWERED;
	const envelopeTop = envelope.top + lowered;
	const small = Math.min(
		(FILLS_WIDTH * envelope.width) / sheet.width,
		(FILLS_HEIGHT * envelope.height) / panelHeight
	);
	const whole = Math.min(
		1,
		(viewport.height - 2 * VIEWPORT_MARGIN) / sheet.height
	);
	const centred = (envelope.width - sheet.width * small) / 2;
	const lasts = FOLDING_TAKES_MS / (count - 1);

	const panels = Array.from({ length: count }, (_, index): FoldPanel => {
		const isLast = index === count - 1;
		const startsAt = FOLDING_STARTS_MS + (count - 1 - index) * lasts;
		return {
			top: index * panelHeight,
			startsAt,
			lasts,
			hidesAt: isLast ? startsAt + lasts / 2 : startsAt,
			leaves: index > 1,
			folds: index > 0,
		};
	});

	return {
		sheet: { width: sheet.width, height: sheet.height },
		panelHeight: panelHeight + OVERLAP,
		panels,
		stops: {
			start: stop(sheet.left - envelope.left, sheet.top - envelopeTop, 1),
			whole: stop(
				(viewport.width - sheet.width * whole) / 2 - envelope.left,
				(viewport.height - sheet.height * whole) / 2 - envelopeTop,
				whole
			),
			above: stop(centred, ABOVE * envelope.height, small),
			inside: stop(centred, INSIDE * envelope.height, small),
		},
	};
}
