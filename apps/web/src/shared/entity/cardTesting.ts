// The helpers the held-card tests share. Test-only: nothing in the app imports this module.
import type { PageCardRecord } from "../../../convex/cli/heldCard.ts";

/** A held record: the values the test names, every field shown, nothing held before, no names. */
export function recordOf(
	record: Partial<PageCardRecord> & Pick<PageCardRecord, "values">
): PageCardRecord {
	return { before: {}, fields: "all", names: {}, ...record };
}

/** The controls a card leaves editable: a field that is not read-only, itself or in its root.
 *  A DS root marks its read-only state with `data-readonly`. */
export function editableControls(): Element[] {
	return [...document.querySelectorAll("input, textarea, select")].filter(
		(element) =>
			element.getAttribute("type") !== "hidden" &&
			!element.hasAttribute("readonly") &&
			element.closest("[data-readonly]") === null
	);
}
