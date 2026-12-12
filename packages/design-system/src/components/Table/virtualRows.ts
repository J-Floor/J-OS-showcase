/**
 * `Table.Root`'s row windowing: the rows' windowed virtualiser over the
 * shared core in `utils/windowVirtualizer.ts`, plus `onEndReached`.
 */
import type { VirtualItem, Virtualizer } from "@tanstack/solid-virtual";
import { type Accessor, createEffect, untrack } from "solid-js";

import {
	createWindowVirtualizer,
	type ScrollParent,
} from "../../utils/windowVirtualizer.ts";

import type { RenderItem } from "./rowGroups.ts";
import type { TableRootProps } from "./Table.tsx";

/** One row's height (`$row-height` in Table.module.scss):
 *  short-component-height + 2 × spacing-near + border-width-decorative.
 *  Stands in for a row the virtualiser has not measured yet, and for one it
 *  could only measure at zero height (see `measureElement`). */
export const ESTIMATED_ROW_HEIGHT = 49;

const END_REACHED_THRESHOLD_ROWS = 10;

export type RowVirtualizer = {
	/** Whether the rows are actually windowed. */
	virtualizing: () => boolean;
	virtualizer: Virtualizer<HTMLElement, Element>;
	/** Scrolls the window to the row with this id, which it may not have
	 *  rendered; false when the rows are not windowed or the row is not
	 *  displayed. */
	scrollToRow: (id: string) => boolean;
	/** The items in view, frozen while the scroll parent is hidden. */
	frozenItems: Accessor<VirtualItem[]>;
};

/**
 * Fires `onEndReached` when the rendered window comes within
 * `END_REACHED_THRESHOLD_ROWS` rows of the last row, once per row count.
 */
function watchEndReached<Data extends Record<string, unknown>>(options: {
	props: Pick<TableRootProps<Data>, "onEndReached" | "loadingMore">;
	rows: RowVirtualizer;
	renderItems: Accessor<RenderItem<Data>[]>;
	hidden: () => boolean;
	loading: () => boolean;
}): void {
	const { props, rows, renderItems, hidden, loading } = options;
	// The row count `onEndReached` last fired for; cleared when the window
	// leaves the end zone, so scrolling back in fires again.
	let endReachedCount: number | undefined;
	createEffect(() => {
		if (!props.onEndReached) return;
		// Cleared while a page loads: one that lands with no rows leaves the
		// count as it was, and the end zone must still ask for the next one.
		if (props.loadingMore) {
			endReachedCount = undefined;
			return;
		}
		if (!rows.virtualizing() || hidden() || loading()) return;
		const count = renderItems().length;
		const last = rows.virtualizer.getVirtualItems().at(-1);
		if (count === 0 || !last) return;
		if (last.index < count - 1 - END_REACHED_THRESHOLD_ROWS) {
			endReachedCount = undefined;
			return;
		}
		if (endReachedCount === count) return;
		endReachedCount = count;
		untrack(() => props.onEndReached?.());
	});
}

export function createRowVirtualizer<
	Data extends Record<string, unknown>,
>(options: {
	props: Pick<
		TableRootProps<Data>,
		"virtualize" | "onEndReached" | "loadingMore"
	>;
	scroll: ScrollParent;
	renderItems: Accessor<RenderItem<Data>[]>;
	/** The `<tbody>`, whose top is where the rows start. */
	body: () => HTMLTableSectionElement | undefined;
	loading: () => boolean;
}): RowVirtualizer {
	const { props, scroll, renderItems, body, loading } = options;

	const windowing = createWindowVirtualizer({
		enabled: () => props.virtualize === true,
		count: () => renderItems().length,
		scroll,
		anchor: body,
		estimatedSize: ESTIMATED_ROW_HEIGHT,
	});
	function scrollToRow(id: string): boolean {
		if (!windowing.windowed()) return false;
		const index = renderItems().findIndex(
			(item) => item.kind === "row" && item.row.id === id
		);
		if (index === -1) return false;
		windowing.virtualizer.scrollToIndex(index);
		return true;
	}

	const rows = {
		virtualizing: windowing.windowed,
		virtualizer: windowing.virtualizer,
		scrollToRow,
		frozenItems: windowing.frozenItems,
	};
	watchEndReached({
		props,
		rows,
		renderItems,
		hidden: scroll.hidden,
		loading,
	});
	return rows;
}
