import {
	type Accessor,
	createEffect,
	createSignal,
	onCleanup,
	untrack,
} from "solid-js";

type EndOfList = {
	/** Ref for the sentinel at the end of the list. */
	watch: (element: HTMLDivElement) => void;
};

/** How far below the viewport the sentinel counts as on screen, so the next
 *  page starts loading before the reader reaches the end. */
const END_LOOKAHEAD_MARGIN = "200px";

/**
 * End-of-list paging. `onEndReached` fires when the sentinel comes on screen,
 * once per entry count. While a page loads the guard is cleared, so a page
 * that lands with no new entries still lets the next request fire (the same
 * rule as the Table's `onEndReached`).
 */
export function createEndOfList(options: {
	count: Accessor<number>;
	loadingMore: Accessor<boolean>;
	onEndReached: () => void;
}): EndOfList {
	const [onScreen, setOnScreen] = createSignal(false);
	let firedForCount: number | undefined;

	createEffect(() => {
		const count = options.count();
		if (options.loadingMore()) {
			firedForCount = undefined;
			return;
		}
		if (!onScreen() || firedForCount === count) return;
		firedForCount = count;
		untrack(options.onEndReached);
	});

	function watch(element: HTMLDivElement): void {
		if (typeof IntersectionObserver === "undefined") return;
		const observer = new IntersectionObserver(
			(entries) => {
				setOnScreen(entries.at(-1)?.isIntersecting === true);
			},
			{ rootMargin: END_LOOKAHEAD_MARGIN }
		);
		observer.observe(element);
		onCleanup(() => {
			observer.disconnect();
		});
	}

	return { watch };
}
