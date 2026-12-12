import type { VirtualItem, Virtualizer } from "@tanstack/solid-virtual";
import { type Accessor, createMemo } from "solid-js";

import {
	createScrollParent,
	createWindowVirtualizer,
	inRange,
} from "../../utils/windowVirtualizer.ts";

/** One rail line's height before it is measured. Same value as a Table row:
 *  a line is a short row with the same spacing. */
const ESTIMATED_LINE_HEIGHT = 49;

export type TimelineWindow<Item extends { index: number }> = {
	/** Ref for the scroll box that holds the timeline (the nearest
	 *  `overflow-y: auto|scroll` ancestor is the one that scrolls). */
	scrollRef: (element: HTMLDivElement) => void;
	/** Ref for the list element, which the scroll margin is measured from. */
	listRef: (element: HTMLUListElement) => void;
	/** Ref for each rendered line: measures it once it is laid out. */
	measure: (element: HTMLElement) => void;
	/** The lines to render: the window while windowing, else every line. */
	visible: Accessor<Item[]>;
	/** Height of the spacer above the window. */
	padTop: Accessor<number>;
	/** Height of the spacer below the window. */
	padBottom: Accessor<number>;
	/** The virtualiser under the window; tests read its item keys. */
	virtualizer: Virtualizer<HTMLElement, Element>;
};

/**
 * Row windowing for the timeline, on the Table's windowing core. It windows
 * only when the scroll box has been measured with a height; otherwise every
 * line renders. A frozen window that points past a shrunk list is trimmed, and
 * when nothing is left in range every line renders.
 *
 * Called once per Timeline, at setup: whether the timeline windows is fixed
 * for its lifetime.
 */
export function createTimelineWindow<Item extends { index: number }>(
	items: Accessor<Item[]>,
	keyOf: (item: Item) => string
): TimelineWindow<Item> {
	const scroll = createScrollParent();
	let list: HTMLUListElement | undefined;

	// A new key function per change of `items`: the virtualiser re-keys its
	// measurement cache when the function changes, which a same-count swap of
	// items needs (an index-keyed cache would keep the old item's height).
	const itemKey = createMemo(() => {
		const list = items();
		return (index: number): string | number => {
			const item = list.at(index);
			return item ? keyOf(item) : index;
		};
	});

	const core = createWindowVirtualizer({
		enabled: () => true,
		count: () => items().length,
		scroll,
		anchor: () => list,
		estimatedSize: ESTIMATED_LINE_HEIGHT,
		itemKey,
	});

	const shown = createMemo<VirtualItem[]>(() => {
		if (!core.windowed()) return [];
		return inRange(core.frozenItems(), items().length);
	});

	const visible = createMemo<Item[]>(() => {
		const all = items();
		const rows = shown();
		if (rows.length === 0) return all;
		return rows.map((virtual) => all[virtual.index]);
	});

	const padTop = createMemo(() => {
		const first = shown().at(0);
		if (!first) return 0;
		return first.start - core.virtualizer.options.scrollMargin;
	});

	const padBottom = createMemo(() => {
		const last = shown().at(-1);
		if (!last) return 0;
		return Math.max(0, core.virtualizer.getTotalSize() - last.end);
	});

	function measure(element: HTMLElement): void {
		// Solid runs a ref before the element's attributes are applied, and
		// measuring writes to the virtualiser, which re-runs this list. The
		// microtask lets both finish first.
		queueMicrotask(() => {
			if (element.isConnected) core.virtualizer.measureElement(element);
		});
	}

	return {
		scrollRef: scroll.ref,
		listRef: (element) => {
			list = element;
		},
		measure,
		visible,
		padTop,
		padBottom,
		virtualizer: core.virtualizer,
	};
}
