import { createEffect, on, onCleanup, type Accessor } from "solid-js";

/** The attribute the timeline puts on the selected row. */
const SELECTED_ROW = '[aria-current="true"]';

/** Scrolls the selected row into view. True once it has, false while the row
 *  is not rendered. */
function scrollToSelected(panel: HTMLElement): boolean {
	const row = panel.querySelector<HTMLElement>(SELECTED_ROW);
	if (row === null) return false;
	row.scrollIntoView({ block: "center" });
	return true;
}

/**
 * Scrolls the `entry` row into view once: now if it is rendered, else when the
 * first page brings it in. A new entry starts again; an entry that leaves the
 * URL stops the watch.
 */
export function followEntry(
	panel: Accessor<HTMLElement | undefined>,
	entry: Accessor<string | undefined>
): void {
	let observer: MutationObserver | undefined;
	function stop(): void {
		observer?.disconnect();
		observer = undefined;
	}
	createEffect(
		on(entry, (current) => {
			stop();
			const target = panel();
			if (
				current === undefined ||
				target === undefined ||
				scrollToSelected(target)
			)
				return;
			observer = new MutationObserver(() => {
				if (scrollToSelected(target)) stop();
			});
			observer.observe(target, { childList: true, subtree: true });
		})
	);
	onCleanup(stop);
}
