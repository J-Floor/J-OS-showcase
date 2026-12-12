/**
 * The windowing core shared by Table rows and Timeline lines: the element a
 * list scrolls in and whether it has a height, and a virtualiser over the
 * list's items, measured against that element.
 */
import {
	createVirtualizer,
	type VirtualItem,
	type Virtualizer,
} from "@tanstack/solid-virtual";
import {
	type Accessor,
	createMemo,
	createSignal,
	onCleanup,
	onMount,
} from "solid-js";

const WINDOW_OVERSCAN = 12;

export type ScrollParent = {
	/** The `ref` of the list's own scroll box, where the walk up starts. */
	ref: (element: HTMLDivElement) => void;
	/** The element that scrolls the items, once mounted; `null` when none. */
	scrollElement: Accessor<HTMLElement | null>;
	/** Whether the scroll parent has been looked for (the list is mounted). */
	mounted: Accessor<boolean>;
	/** The scroll parent's current inner height. */
	scrollParentHeight: Accessor<number>;
	/** Whether the scroll parent has EVER had a height. */
	hasEverBeenVisible: Accessor<boolean>;
	/** Whether the scroll parent is there but 0 high (a hidden tab panel). */
	hidden: () => boolean;
};

/**
 * The element that actually scrolls this list vertically. The design system
 * does not know the app's layout — it may be a shell region several levels
 * up, or the list's own scroll box — so find it rather than assume it.
 *
 * Starts AT `scrollReference`, not above it. That element carries the horizontal
 * overflow, which makes it a scroll container in both axes; once a caller
 * bounds its height it is the box the rows scroll in and the sticky header
 * sticks to. Skipping it sent the virtualiser to measure the page region
 * instead, so it windowed against a viewport the rows were no longer moving
 * through.
 */
function findScrollParent(start: HTMLElement | undefined): HTMLElement | null {
	let node: HTMLElement | null = start ?? null;
	while (node) {
		const overflow = getComputedStyle(node).overflowY;
		if (overflow === "auto" || overflow === "scroll") return node;
		node = node.parentElement;
	}
	return null;
}

export function createScrollParent(): ScrollParent {
	let scrollReference: HTMLDivElement | undefined;
	function captureScrollReference(element: HTMLDivElement): void {
		scrollReference = element;
	}

	// Resolved once the wrapper is in the document; until then there is nothing
	// to walk up from. `onMount` runs before the browser paints, so the rows
	// below are never rendered twice on screen — the first pass is skipped, not
	// shown and replaced.
	const [scrollElement, setScrollElement] = createSignal<HTMLElement | null>(
		null
	);
	const [mounted, setMounted] = createSignal(false);

	/**
	 * The scroll parent's current inner height, tracked reactively so
	 * `windowed()` can react to it. Kept as a signal (not read via
	 * `el.clientHeight` at call time) because clientHeight is a plain DOM
	 * property — a Solid tracked scope reading it never subscribes, so the
	 * decision to virtualise would freeze at whatever value it saw on mount.
	 *
	 * That matters most for a table living inside an Ark tab panel: the panel
	 * is kept mounted between visits and hidden with `[hidden]` — clientHeight
	 * flips 0 ↔ real without any signal changing. Without a live subscription
	 * here, a table mounted while hidden stays in the un-virtualised fallback
	 * forever, and a table mounted while visible has no way to re-measure
	 * after a hide/show cycle (the blank-after-tab-switch state a previous
	 * `needsRemeasure` heuristic tried to patch after the fact). The column
	 * layout re-measures its headers off the same signal.
	 */
	const [scrollParentHeight, setScrollParentHeight] = createSignal(0);

	/** Whether the scroll parent has EVER had a height. Until then a hidden
	 *  list has nothing to window against, so it shows skeleton rows (Table)
	 *  rather than rendering everything. After that, a height of 0 means
	 *  "hidden tab", and the rendered window is frozen as-is (`frozenItems`). */
	const hasEverBeenVisible = createMemo<boolean>(
		(prev) => prev || scrollParentHeight() > 0,
		false
	);
	function hidden(): boolean {
		return scrollElement() !== null && scrollParentHeight() === 0;
	}

	onMount(() => {
		const element = findScrollParent(scrollReference);
		setScrollElement(element);
		setMounted(true);
		if (!element) return;
		// Seed the initial height before wiring the observer, so a browser
		// without `ResizeObserver` still virtualises a laid-out table (it just
		// won't react to later resizes) instead of falling back to render-all.
		setScrollParentHeight(element.clientHeight);
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(() => {
			setScrollParentHeight(element.clientHeight);
		});
		observer.observe(element);
		onCleanup(() => {
			observer.disconnect();
		});
	});

	return {
		ref: captureScrollReference,
		scrollElement,
		mounted,
		scrollParentHeight,
		hasEverBeenVisible,
		hidden,
	};
}

type WindowVirtualizerOptions = {
	/** Whether the caller asked for windowing (`virtualize`). */
	enabled: () => boolean;
	count: () => number;
	scroll: ScrollParent;
	/** The element the items start at: the scroll margin is its offset. */
	anchor: () => HTMLElement | undefined;
	/** One item's height before it is measured: the first paint's scrollbar
	 *  length, and the height an item the virtualiser could only measure at
	 *  zero keeps (see `measureElement`). */
	estimatedSize: number;
	/** Measurement-cache key for each index, read reactively: a new function
	 *  identity re-keys the cache, which a same-count change of items needs.
	 *  Default: the index. */
	itemKey?: Accessor<(index: number) => string | number>;
};

type WindowVirtualizer = {
	/** Whether the items are actually windowed. */
	windowed: () => boolean;
	virtualizer: Virtualizer<HTMLElement, Element>;
	/** The items in view. Frozen while the scroll parent is hidden: a zero-size
	 *  viewport would collapse the window to nothing, so the last one is kept. */
	frozenItems: Accessor<VirtualItem[]>;
};

function indexKey(index: number): number {
	return index;
}
function defaultItemKey(): (index: number) => number {
	return indexKey;
}

export function createWindowVirtualizer(
	options: WindowVirtualizerOptions
): WindowVirtualizer {
	const { scroll } = options;

	/**
	 * Whether to actually window the items. Requires a scroll container to
	 * measure against — with no scrollable ancestor there is no viewport to
	 * compute a window from and every item would be culled, so rendering
	 * everything is the fallback for a list that is merely laid out
	 * unusually (jsdom, or an ancestor without `overflow: auto|scroll`).
	 *
	 * A scroll parent that has been visible before keeps virtualizing even
	 * once its height drops to 0 (a hidden tab panel). There is nothing to
	 * re-window against at that point, so the rendered window is frozen (see
	 * `frozenItems`) rather than recomputed against a zero-size viewport. Only
	 * a scroll parent that has NEVER been measured with a height falls back
	 * further: a Table shows skeleton rows (`Windowed` in TableBody.tsx), and a
	 * Timeline renders every line.
	 */
	function windowed(): boolean {
		return (
			options.enabled() &&
			scroll.scrollElement() !== null &&
			scroll.hasEverBeenVisible()
		);
	}

	const virtualizer = createVirtualizer({
		get count() {
			return windowed() ? options.count() : 0;
		},
		// `null` when not windowed: the virtualiser then installs no scroll or
		// resize observer at all.
		getScrollElement: () => (windowed() ? scroll.scrollElement() : null),
		estimateSize: () => options.estimatedSize,
		// Enough that a fast flick does not show blank rows, few enough that the
		// mounted-widget count stays a fraction of the list.
		overscan: WINDOW_OVERSCAN,
		// A getter, like `count`: the virtualiser re-reads it when the items
		// change, so a new key function re-keys the measurement cache.
		get getItemKey() {
			return (options.itemKey ?? defaultItemKey)();
		},
		/**
		 * NEVER cache a zero.
		 *
		 * An item measured while nothing on screen has been laid out reports a
		 * height of 0 — which happens whenever it is inside a container that
		 * mounts before it is shown. Ark's `Tabs` with `lazyMount` does exactly
		 * that: the panel is mounted, its rows render and measure, and only then
		 * is it revealed.
		 *
		 * A cached 0 is a trap the virtualiser cannot climb out of. An item of
		 * height 0 adds nothing to the total size, so the window never extends
		 * far enough to reach it, so it is never re-rendered, so it is never
		 * re-measured. A grouped table once settled with its last four items
		 * pinned at 0: `count` was 19 but `getTotalSize()` was 784 — exactly the
		 * sum of the fifteen rows that HAD been measured — so the table ended at
		 * row fifteen with no spacer beneath it and nothing left to scroll to.
		 * Its last two groups simply were not on the page.
		 *
		 * Falling back to the estimate keeps the item in the total, so the window
		 * still reaches it, and the next measurement — taken once it is visible
		 * — replaces the estimate with the truth.
		 */
		measureElement: (element) => {
			const height = element.getBoundingClientRect().height;
			return height > 0 ? height : options.estimatedSize;
		},
		get scrollMargin() {
			// Distance from the top of the scroll container's content to the top
			// of the anchor — the header and anything above it.
			const anchor = options.anchor();
			if (!anchor) return 0;
			const parent = scroll.scrollElement();
			return parent
				? anchor.getBoundingClientRect().top -
						parent.getBoundingClientRect().top +
						parent.scrollTop
				: 0;
		},
	});

	/**
	 * The items in view, frozen while the scroll parent is hidden.
	 *
	 * `virtualizer.getVirtualItems()` is NOT a plain array — the solid wrapper
	 * keeps it in a Solid store and updates it via `reconcile()` (keyed by
	 * index) on every internal recompute, including the one triggered by the
	 * scroll parent's own resize-to-0. `reconcile` mutates that store's array
	 * in place, so simply holding onto the reference returned here would still
	 * collapse to empty the moment the store recomputes — caching has to take
	 * its own copy of the *array*, not the live store, to actually freeze. The
	 * per-item objects inside stay the live store's own proxies (reconcile keeps
	 * their identity stable by index), which is what lets `<For>` leave the
	 * already-mounted rows alone.
	 *
	 * Also freeze on RE-SHOW, not just while hidden: virtual-core's
	 * `calculateRange` returns `[]` whenever the viewport's `outerSize` is 0, so
	 * the store sits empty for the whole time the list is hidden. On return, the
	 * scroll parent's `ResizeObserver` fires and flips `hidden()` false BEFORE
	 * the virtualiser has recomputed against the new size — so the first read
	 * after a resize can still see the stale empty store. Reading straight off
	 * `hidden()` alone would unmount every row for that one frame (padTop and
	 * padBottom collapse to 0, forcing a layout via the `scrollMargin` getter's
	 * `getBoundingClientRect`), which is the exact freeze this code exists to
	 * prevent — just retriggered on the way back in. Guarding on "the live store
	 * just went empty while we know there ARE items to render" catches that
	 * frame regardless of which observer fires first, so this no longer depends
	 * on the scroll parent's observer registering before the virtualiser's.
	 */
	let lastItems: VirtualItem[] = [];
	const frozenItems = createMemo<VirtualItem[]>(() => {
		const live = virtualizer.getVirtualItems();
		if (scroll.hidden() || (live.length === 0 && options.count() > 0)) {
			return lastItems;
		}
		lastItems = [...live];
		return lastItems;
	});

	return { windowed, virtualizer, frozenItems };
}

/** Keeps the virtual items whose index is still a real item: a frozen window
 *  can outlive a shrink of the list it was computed for. */
export function inRange(items: VirtualItem[], count: number): VirtualItem[] {
	return items.filter((item) => item.index < count);
}
