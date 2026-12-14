import type { VirtualItem, Virtualizer } from "@tanstack/solid-virtual";
import { type Accessor, createMemo } from "solid-js";

import {
	createScrollParent,
	createWindowVirtualizer,
	inRange,
} from "./windowVirtualizer.ts";

export type ListWindow<Item extends { index: number }> = {
	/** Ref for the scroll box that holds the list (the nearest
	 *  `overflow-y: auto|scroll` ancestor is the one that scrolls). */
	scrollRef: (element: HTMLElement) => void;
	/** Ref for the list element, which the scroll margin is measured from. */
	listRef: (element: HTMLElement) => void;
	/** Ref for each rendered item: measures it once it is laid out. */
	measure: (element: HTMLElement) => void;
	/** The items to render: the window while windowing, else every item. */
	visible: Accessor<Item[]>;
	/** Height of the spacer above the window. */
	padTop: Accessor<number>;
	/** Height of the spacer below the window. */
	padBottom: Accessor<number>;
	/** Brings item `index` into view: the virtualiser while windowed. Else the
	 *  rendered row with that `data-index` is scrolled into view, so an
	 *  unwindowed row needs `data-index`. */
	scrollToIndex: (index: number) => void;
	/** The virtualiser under the window; tests read its item keys. */
	virtualizer: Virtualizer<HTMLElement, Element>;
};

/**
 * A list window for any windowed list (the Timeline, dropdowns), on the
 * Table's windowing core. It windows only when the scroll box has been
 * measured with a height; otherwise every item renders. A frozen window that
 * points past a shrunk list is trimmed, and when nothing is left in range
 * every item renders.
 *
 * Called once per list, at setup: whether the list windows is fixed for its
 * lifetime.
 */
export function createListWindow<Item extends { index: number }>(
	items: Accessor<Item[]>,
	keyOf: (item: Item) => string,
	estimatedSize: number
): ListWindow<Item> {
	const scroll = createScrollParent();
	let list: HTMLElement | undefined;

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
		estimatedSize,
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

	function scrollToIndex(index: number): void {
		if (core.windowed()) {
			core.virtualizer.scrollToIndex(index, {
				align: "center",
				behavior: "auto",
			});
			return;
		}
		list?.querySelector<HTMLElement>(
			`[data-index="${String(index)}"]`
		)?.scrollIntoView({ block: "nearest" });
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
		scrollToIndex,
		virtualizer: core.virtualizer,
	};
}
