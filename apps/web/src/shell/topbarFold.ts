/** The top bar's actions, by what they do. */
export type TopbarActionId =
	| "notifications"
	| "music"
	| "theme"
	| "settings"
	| "signout"
	| "shortcuts";

/** The widths the top bar's fold decision is made from, in CSS pixels.
 *
 * `bar` is the bar's content box (padding excluded). `heading` is the
 * heading's full text width, not its shrunk box. `search` is the search
 * control's width as it would be drawn. `gap` is the bar's gap: the bar holds
 * three items with two gaps between them. `actionGap` is the gap between the
 * action icons. `menu` is the ⋯ button's width, and `actions` holds each
 * action's own width; an action of width 0 is not shown and is neither kept
 * nor folded. */
export type TopbarSizes = {
	bar: number;
	heading: number;
	search: number;
	gap: number;
	actionGap: number;
	menu: number;
	actions: readonly { id: TopbarActionId; width: number }[];
};

/** The order in which actions keep their place: the last one folds first. */
const KEEP_ORDER: readonly TopbarActionId[] = [
	"notifications",
	"theme",
	"music",
	"settings",
	"signout",
	"shortcuts",
];

/** Whether the ⋯ menu shows: it lists every folded action but shortcuts,
 * which has no menu item. */
export function needsMenu(folded: ReadonlySet<TopbarActionId>): boolean {
	return [...folded].some((id) => id !== "shortcuts");
}

/** The actions that fold into the ⋯ menu so the rest fit beside the heading
 * and the search. Actions fold from the end of the keep order, one at a time,
 * until what stays (with the ⋯ button, once any menu item folds) fits in the
 * bar's width less the heading, the search and two gaps. Decided only from
 * widths folding does not change, so the result is stable. */
export function foldedActions(sizes: TopbarSizes): ReadonlySet<TopbarActionId> {
	const widthOf = new Map<TopbarActionId, number>(
		sizes.actions.map(({ id, width }) => [id, width])
	);
	const shown = KEEP_ORDER.filter((id) => (widthOf.get(id) ?? 0) > 0);
	const available = sizes.bar - sizes.heading - sizes.search - 2 * sizes.gap;
	for (let kept = shown.length; kept >= 0; kept--) {
		const folded = new Set(shown.slice(kept));
		const widths = shown.slice(0, kept).map((id) => widthOf.get(id) ?? 0);
		if (needsMenu(folded)) widths.push(sizes.menu);
		const group =
			widths.length === 0
				? 0
				: widths.reduce((sum, width) => sum + width, 0) +
					sizes.actionGap * (widths.length - 1);
		if (group <= available) return folded;
	}
	return new Set(shown);
}
