import { type Accessor, createSignal, onCleanup, onMount } from "solid-js";

import { type TopbarActionId, foldedActions } from "./topbarFold.ts";

/** Elements the fold reads. `bar` is the app's top bar, `actions` the group of
 * action icons inside it. Each action is a `[data-topbar-action]` child of
 * that group. The heading and the search control are found inside the bar;
 * they have no ref of their own. */
type TopbarFoldReferences = {
	bar: () => HTMLElement | undefined;
	actions: () => HTMLElement | undefined;
};

/** Two sets with the same members are the same value, so a re-measure that
 * decides the same thing keeps the set it already has. */
function sameMembers(
	previous: ReadonlySet<TopbarActionId>,
	next: ReadonlySet<TopbarActionId>
): boolean {
	return (
		previous.size === next.size && [...next].every((id) => previous.has(id))
	);
}

/** The heading is the bar's own `h1` (Breadcrumbs). */
function headingIn(bar: HTMLElement | undefined): HTMLElement | undefined {
	return bar?.querySelector<HTMLElement>(":scope > h1") ?? undefined;
}

function px(value: string): number {
	return Number.parseFloat(value) || 0;
}

/** The heading's full text width: its crumbs and separators at their natural
 * size, not the shrunk box the ellipsis leaves. */
function headingWidth(heading: HTMLElement): number {
	const children = Array.from(heading.children);
	const gap = px(getComputedStyle(heading).columnGap);
	const contents = children.reduce(
		(sum, child) => sum + child.scrollWidth,
		0
	);
	return contents + gap * Math.max(children.length - 1, 0);
}

/** The search control's width in the fold. While the full field shows it counts
 * as 0: the field is elastic (`flex: 1 1 0`) and gives way first, so it never
 * decides the fold. Below the `topbar-search-collapsed` threshold the field is
 * hidden and its icon shows; the icon's real width is counted. The field sits
 * right after the heading, and the icon after the field. */
function searchWidth(heading: HTMLElement): number {
	const field = heading.nextElementSibling;
	if (
		!(field instanceof HTMLElement) ||
		getComputedStyle(field).display !== "none"
	)
		return 0;
	const icon = field.nextElementSibling;
	return icon instanceof HTMLElement ? icon.offsetWidth : 0;
}

/** Each action's own width, by id. A folded action keeps its natural width
 * (it is out of flow, not shrunk), and a hidden one measures 0. */
function measuredActions(
	group: HTMLElement
): { id: TopbarActionId; width: number }[] {
	return Array.from(
		group.querySelectorAll<HTMLElement>(":scope > [data-topbar-action]"),
		(element) => ({
			id: element.dataset.topbarAction as TopbarActionId,
			width: element.offsetWidth,
		})
	);
}

/** Which top bar actions fold into the ⋯ menu. Measured, not queried by
 * width. Re-measured when the bar's size changes, when anything inside it
 * changes (an action that appears or disappears, a remounted group, a new
 * route), when
 * the heading's text changes, and when web fonts load.
 *
 * Only widths that folding leaves alone are read: the bar, the heading, the
 * search, the gaps, and each action's own width. The group's width and the ⋯
 * button are not read, since folding changes both. The result keeps its
 * identity while its members do not change, so nothing re-renders. */
export function useTopbarFold(
	references: TopbarFoldReferences
): Accessor<ReadonlySet<TopbarActionId>> {
	const [folded, setFolded] = createSignal<ReadonlySet<TopbarActionId>>(
		new Set<TopbarActionId>(),
		{ equals: sameMembers }
	);

	function measure(): void {
		const bar = references.bar();
		const group = references.actions();
		const heading = headingIn(bar);
		if (!bar || !group || !heading) return;
		const style = getComputedStyle(bar);
		const content =
			bar.clientWidth - px(style.paddingLeft) - px(style.paddingRight);
		const actions = measuredActions(group);
		setFolded(
			foldedActions({
				bar: content,
				heading: headingWidth(heading),
				search: searchWidth(heading),
				gap: px(style.columnGap),
				actionGap: px(getComputedStyle(group).columnGap),
				menu: Math.max(0, ...actions.map(({ width }) => width)),
				actions,
			})
		);
	}

	onMount(() => {
		const bar = references.bar();
		if (!bar) return;
		let isAlive = true;
		// Folding changes the size of the actions group, so observing the
		// group, or a heading that a measure moves, would loop. The bar's size
		// does not depend on the fold.
		const resizes = new ResizeObserver(measure);
		resizes.observe(bar);

		// A child change inside the bar covers an action that appears or goes,
		// such as the music button while the seasonal theme is worn, and a
		// remounted actions group.
		const mutations = new MutationObserver(measure);
		mutations.observe(bar, {
			childList: true,
			subtree: true,
			characterData: true,
		});

		measure();
		if ("fonts" in document) {
			void document.fonts.ready.then(() => {
				if (isAlive) measure();
			});
		}
		onCleanup(() => {
			isAlive = false;
			resizes.disconnect();
			mutations.disconnect();
		});
	});

	return folded;
}
