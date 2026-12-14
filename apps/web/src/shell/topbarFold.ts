/** The widths the top bar's fold decision is made from, in CSS pixels.
 *
 * `bar` is the bar's content box (padding excluded). `heading` is the
 * heading's full text width, not its shrunk box. `search` is the search
 * control's width as it would be drawn. `actions` is the action icons'
 * group. `gap` is the bar's gap, and the bar holds three items with two gaps
 * between them. */
type TopbarSizes = {
	bar: number;
	heading: number;
	search: number;
	actions: number;
	gap: number;
};

/** True when the action icons do not fit beside the heading and the search,
 * so they fold into the ⋯ menu. The heading is counted at its full width, so
 * the fold does not wait for the heading to ellipsise. While the full search
 * field shows, the heading may still ellipsise first: the field counts as 0
 * and gives way before anything else. */
export function foldsActions(sizes: TopbarSizes): boolean {
	const { bar, heading, search, actions, gap } = sizes;
	return heading + search + actions + 2 * gap > bar;
}
