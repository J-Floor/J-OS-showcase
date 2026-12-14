/**
 * A table group's collapse or expand as a list motion (utils/listMotion.ts):
 * the rows of the `<tbody>` are its rows, a row is named by its id and a
 * group header by its group's key (styles/viewTransition.scss). Instant, as
 * the list motion is, under reduced motion, without the API, or with no row
 * on screen.
 */

import {
	nameByAttributes,
	toggleListWithMotion,
} from "../../utils/listMotion.ts";
import { MORPH_OF } from "../../utils/morphNames.ts";

/** The table's rows: its `<tbody>`'s direct `<tr>` children. A row is named
 *  by its id (`MORPH_OF`). */
const TABLE_ROWS = ":scope > tr";
const tableNameOf = nameByAttributes(MORPH_OF);

/**
 * Runs `toggle` (one group's collapse when `isCollapsing`, else its expand)
 * as a transition of the rows of `body`, the table's `<tbody>`.
 */
export function toggleGroupWithMotion(
	body: HTMLElement | null,
	isCollapsing: boolean,
	toggle: () => void
): void {
	toggleListWithMotion({
		list: body,
		rows: TABLE_ROWS,
		nameOf: tableNameOf,
		isCollapsing,
		toggle,
	});
}
