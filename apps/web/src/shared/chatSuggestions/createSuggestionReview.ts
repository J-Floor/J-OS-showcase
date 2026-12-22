import { useSearchParams } from "@solidjs/router";
import { createEffect, createSignal, on } from "solid-js";

import type { EntitySelection } from "../entity/createEntitySelection.ts";
import {
	createSheetNav,
	type SheetNavState,
} from "../entity/createSheetNav.ts";

import type { Suggestion } from "./reviewParts.tsx";

/** Runs once a decision has ended; `isDone` says whether it went through. */
type Decided = (isDone: boolean) => void;

export type SuggestionReview = {
	nav: SheetNavState;
	/** Called as a decision on the shown suggestion starts, while the row still
	 *  has its place in the list. */
	startDeciding: () => Decided;
};

/**
 * The list the board reviews from, for a live list that drops a suggestion as
 * soon as it is decided. The one being decided stays until the URL names
 * another: the URL moves a moment after the sheet does, and a URL that names a
 * missing row closes the sheet.
 */
export function createReviewRows(
	live: () => Suggestion[] | undefined,
	parameter: string
) {
	const [params] = useSearchParams();
	const [held, hold] = createSignal<Suggestion>();
	createEffect(
		on(
			() => params[parameter],
			(named) => {
				if (named !== held()?._id) hold(undefined);
			}
		)
	);
	function rows(): Suggestion[] | undefined {
		const loaded = live();
		const kept = held();
		if (!loaded || !kept) return loaded;
		return loaded.some((row) => row._id === kept._id)
			? loaded
			: [...loaded, kept];
	}
	return { rows, hold };
}

/** The ids after `current`, in the order the table shows. */
function idsAfter(
	displayed: readonly Suggestion[],
	current: Suggestion
): ReadonlySet<string> {
	const index = displayed.findIndex((row) => row._id === current._id);
	return new Set(displayed.slice(index + 1).map((row) => row._id));
}

/**
 * The review sheet's way through the list: prev/next over the rows as the
 * table shows them, and after a decision the next pending one, or a close when
 * there is none.
 */
export function createSuggestionReview(options: {
	displayed: () => readonly Suggestion[];
	selection: EntitySelection<Suggestion>;
	/** From {@link createReviewRows}, for a list that drops decided rows. */
	hold?: (row: Suggestion | undefined) => void;
}): SuggestionReview {
	const { displayed, selection } = options;
	function isShowing(row: Suggestion): boolean {
		return selection.open() && selection.requestedId() === row._id;
	}
	return {
		nav: createSheetNav({
			items: displayed,
			currentId: selection.requestedId,
			onSelect: selection.openRow,
		}),
		startDeciding: () => {
			const current = selection.selected();
			if (current === undefined) return () => {};
			const following = idsAfter(displayed(), current);
			options.hold?.(current);
			return (isDone) => {
				if (!isDone) {
					options.hold?.(undefined);
					return;
				}
				// The board may have moved on or closed the sheet meanwhile.
				if (!isShowing(current)) return;
				// Read now: someone else may have decided the next one meanwhile.
				const next = displayed().find(
					(row) => following.has(row._id) && row.status === "pending"
				);
				if (next) selection.openRow(next);
				else selection.close();
			};
		},
	};
}
