import { type Accessor, createSignal, onCleanup, onMount } from "solid-js";

import { foldsActions } from "./topbarFold.ts";

/** Elements the fold reads. `bar` is the app's top bar, `actions` the group of
 * action icons inside it. The heading and the search control are found inside
 * the bar; they have no ref of their own. */
type TopbarFoldReferences = {
	bar: () => HTMLElement | undefined;
	actions: () => HTMLElement | undefined;
};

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

/** Whether the top bar's action icons fold into the ⋯ menu. Measured, not
 * queried by width: the icons fold only when they do not fit beside the
 * heading and the search. Re-measured when the bar's size changes, when its
 * children change (a remounted heading or actions group, or a new route), when
 * the heading's text changes, and when web fonts load. */
export function useTopbarFold(
	references: TopbarFoldReferences
): Accessor<boolean> {
	const [folded, setFolded] = createSignal(false);

	function measure(): void {
		const bar = references.bar();
		const actions = references.actions();
		const heading = headingIn(bar);
		if (!bar || !actions || !heading) return;
		const style = getComputedStyle(bar);
		const content =
			bar.clientWidth - px(style.paddingLeft) - px(style.paddingRight);
		setFolded(
			foldsActions({
				bar: content,
				heading: headingWidth(heading),
				search: searchWidth(heading),
				actions: actions.scrollWidth,
				gap: px(style.columnGap),
			})
		);
	}

	onMount(() => {
		const bar = references.bar();
		if (!bar) return;
		let isAlive = true;
		// The resize observer watches only the bar and the actions group. The
		// heading's width follows the bar, and its text changes reach the
		// mutation observer, so the heading is never observed: observing it
		// would make a measure that moves the heading trigger "ResizeObserver
		// loop" errors.
		const resizes = new ResizeObserver(measure);

		// Observe the current bar and actions. Called again whenever the bar's
		// children change, since a remount replaces the nodes.
		function watch(): void {
			resizes.disconnect();
			const target = references.bar();
			if (!target) return;
			resizes.observe(target);
			const actions = references.actions();
			if (actions) resizes.observe(actions);
		}

		const mutations = new MutationObserver(() => {
			watch();
			measure();
		});
		mutations.observe(bar, {
			childList: true,
			subtree: true,
			characterData: true,
		});

		watch();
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
