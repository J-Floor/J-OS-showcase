import type { Ledge } from "./landing.ts";
import { createPile, resizePile, setSliding, type Pile } from "./pile.ts";

export type LedgeRule = {
	selector: string;
	cap: number;
	isCard?: boolean;
	/** The top border is clear and only makes a gap: things land below it. */
	isUnderBorder?: boolean;
};

type Scroll = { distance: number; ledges: Ledge[] };

type Options = {
	root: HTMLElement;
	rules: readonly LedgeRule[];
	/** `isMoving` when what moved goes on moving for a while. */
	onDirty: (isMoving: boolean) => void;
};

type Landed = {
	id: number;
	pile: Pile;
	box: DOMRect;
	viewport: { width: number; height: number };
};

type Position = { top: number; left: number };

const SHAKE_DISTANCE = 30;
const EDGE_TOLERANCE = 1;

const MOTION_EVENTS = [
	["transitionrun", true],
	["animationstart", true],
	["transitionend", false],
	["animationend", false],
] as const;

function isShown(element: Element): boolean {
	return (
		!("checkVisibility" in element) ||
		element.checkVisibility({
			opacityProperty: true,
			visibilityProperty: true,
		})
	);
}

function scrolls(element: Element): boolean {
	const { overflowY } = getComputedStyle(element);
	return overflowY !== "" && overflowY !== "visible";
}

function positionOf(element: Element): Position {
	return { top: element.scrollTop, left: element.scrollLeft };
}

/** The elements under `root` that match a rule, each with its cap, and whether
 * they are on screen. */
function watchElements({ root, rules, onDirty }: Options) {
	const selector = rules.map((rule) => rule.selector).join(",");
	const found = new Map<Element, LedgeRule>();
	const seen = new Set<Element>();
	const added = new Set<Element>([root]);
	let hasRemovals = false;

	const sizes = new ResizeObserver(() => {
		onDirty(false);
	});
	const sights = new IntersectionObserver((entries) => {
		for (const { target, isIntersecting } of entries) {
			if (isIntersecting) seen.add(target);
			else seen.delete(target);
		}
		onDirty(false);
	});
	const mutations = new MutationObserver((records) => {
		for (const record of records) {
			hasRemovals ||= record.removedNodes.length > 0;
			for (const node of record.addedNodes)
				if (node instanceof Element) added.add(node);
		}
		onDirty(false);
	});
	mutations.observe(root, { childList: true, subtree: true });
	sizes.observe(root);

	function discover(element: Element): void {
		const rule = rules.find((each) => element.matches(each.selector));
		if (!rule || found.has(element)) return;
		found.set(element, rule);
		sizes.observe(element);
		sights.observe(element);
	}

	function forget(element: Element): void {
		found.delete(element);
		seen.delete(element);
		sizes.unobserve(element);
		sights.unobserve(element);
	}

	/** Takes in what was added and removed. Returns the elements added, which
	 * may have moved under other ancestors. */
	function scan(): Element[] {
		const arrived: Element[] = [];
		for (const node of added) {
			if (!root.contains(node)) continue;
			if (node !== root) arrived.push(node);
			arrived.push(...node.querySelectorAll(selector));
		}
		added.clear();
		for (const element of arrived) discover(element);
		if (hasRemovals)
			for (const element of found.keys())
				if (!root.contains(element)) forget(element);
		hasRemovals = false;
		return arrived;
	}

	return {
		found,
		seen,
		scan,
		dispose(): void {
			mutations.disconnect();
			sizes.disconnect();
			sights.disconnect();
		},
	};
}

/** How far each scrolling container moved since it last shook what lies on it. */
function followScrolls() {
	const positions = new WeakMap<Element, Position>();
	const scrolled = new Set<Element>();
	const distances = new Map<Element, number>();

	return {
		record(container: Element): void {
			scrolled.add(container);
		},
		/** Notes where a container stands before it first scrolls. */
		remember(container: Element): void {
			if (!positions.has(container))
				positions.set(container, positionOf(container));
		},
		/** Returns the containers that scrolled since the last measure. */
		measure(): Element[] {
			const moved = [...scrolled];
			for (const container of moved) {
				const before = positions.get(container);
				const now = positionOf(container);
				positions.set(container, now);
				if (!before) continue;
				const distance =
					Math.abs(now.top - before.top) +
					Math.abs(now.left - before.left);
				distances.set(
					container,
					(distances.get(container) ?? 0) + distance
				);
			}
			scrolled.clear();
			return moved;
		},
		take(): [Element, number][] {
			const due = [...distances].filter(
				([container, distance]) =>
					!container.isConnected || distance >= SHAKE_DISTANCE
			);
			for (const [container] of due) distances.delete(container);
			return due.filter(([container]) => container.isConnected);
		},
	};
}

/** Nothing is below an element that lies along the bottom of the window, as a
 * phone's bottom bar does. */
function liesAtBottom(box: DOMRect): boolean {
	return (
		box.top >= window.innerHeight / 2 &&
		Math.abs(box.bottom - window.innerHeight) <= EDGE_TOLERANCE
	);
}

/** Whether what changed calls for deciding again if a pile slides. A scroll
 * moves an element without changing what it is. */
function hasChangedShape(
	before: Landed,
	box: DOMRect,
	isScrolled: boolean
): boolean {
	const isResized =
		before.box.width !== box.width ||
		before.box.height !== box.height ||
		before.viewport.width !== window.innerWidth ||
		before.viewport.height !== window.innerHeight;
	const isMoved = before.box.left !== box.left || before.box.top !== box.top;
	return isResized || (isMoved && !isScrolled);
}

/** Each element keeps its pile for as long as it lives. */
function keepPiles() {
	const landed = new WeakMap<Element, Landed>();
	let lastId = 0;

	function start(box: DOMRect, cap: number) {
		lastId += 1;
		const isSliding = !liesAtBottom(box);
		return {
			id: lastId,
			pile: createPile(box.width, cap, { slides: isSliding }),
		};
	}

	return (
		element: Element,
		{
			box,
			cap,
			isScrolled,
		}: { box: DOMRect; cap: number; isScrolled: boolean }
	): Landed => {
		const before = landed.get(element);
		const { id, pile } = before ?? start(box, cap);
		const viewport = {
			width: window.innerWidth,
			height: window.innerHeight,
		};
		const entry = { id, pile, box, viewport };
		if (before) {
			if (before.box.width !== box.width)
				entry.pile = resizePile(pile, box.width);
			if (hasChangedShape(before, box, isScrolled))
				setSliding(entry.pile, !liesAtBottom(box));
		}
		landed.set(element, entry);
		return entry;
	};
}

/** The elements from the parent up to `root` that clip what is inside them. */
function scrollersAround(element: Element, root: Element): Element[] {
	const scrollers: Element[] = [];
	let ancestor = element === root ? null : element.parentElement;
	while (ancestor) {
		if (scrolls(ancestor)) scrollers.push(ancestor);
		ancestor = ancestor === root ? null : ancestor.parentElement;
	}
	return scrollers;
}

/** The part of the window where the element's things may show. A pile at the very
 * top of a container that is not scrolled may stand above it by its cap. */
function clipOf(
	scrollers: Element[],
	cap: number,
	boxOf: (element: Element) => DOMRect
): { clipTop: number; clipBottom: number } {
	let clipTop = 0;
	let clipBottom = window.innerHeight;
	for (const scroller of scrollers) {
		const around = boxOf(scroller);
		const headroom = scroller.scrollTop === 0 ? cap : 0;
		clipTop = Math.max(clipTop, around.top - headroom);
		clipBottom = Math.min(clipBottom, around.bottom);
	}
	return { clipTop, clipBottom };
}

function listenForMovement(
	{ root, onDirty }: Options,
	on: { scroll: (target: Element) => void; resize: () => void },
	signal: AbortSignal
): void {
	const captured = { capture: true, passive: true, signal };
	root.addEventListener(
		"scroll",
		(event) => {
			if (event.target instanceof Element) on.scroll(event.target);
			onDirty(false);
		},
		captured
	);
	for (const [type, isMoving] of MOTION_EVENTS)
		root.addEventListener(
			type,
			() => {
				onDirty(isMoving);
			},
			captured
		);
	window.addEventListener(
		"resize",
		() => {
			on.resize();
			onDirty(false);
		},
		{ passive: true, signal }
	);
}

function ledgesInside(
	measured: Map<Element, Ledge>,
	container: Element
): Ledge[] {
	return [...measured]
		.filter(
			([element]) => element !== container && container.contains(element)
		)
		.map(([, ledge]) => ledge);
}

function closestLedge(
	measured: Map<Element, Ledge>,
	target: Element
): Ledge | undefined {
	let element: Element | null = target;
	while (element) {
		const ledge = measured.get(element);
		if (ledge) return ledge;
		element = element.parentElement;
	}
	return undefined;
}

/** Which elements under `root` things land on, where they are, and how far the
 * containers around them scrolled. It only reads layout in `measure`. */
export function trackLedges(options: Options) {
	const elements = watchElements(options);
	const scrolled = followScrolls();
	const pileFor = keepPiles();
	let scrollers = new WeakMap<Element, Element[]>();
	let measured = new Map<Element, Ledge>();

	function scrollersOf(element: Element): Element[] {
		const known = scrollers.get(element);
		if (known) return known;
		const list = scrollersAround(element, options.root);
		for (const scroller of list) scrolled.remember(scroller);
		scrollers.set(element, list);
		return list;
	}

	function measure(): Ledge[] {
		for (const element of elements.scan()) scrollers.delete(element);
		const moved = scrolled.measure();
		const boxes = new Map<Element, DOMRect>();
		function boxOf(element: Element): DOMRect {
			const box = boxes.get(element) ?? element.getBoundingClientRect();
			boxes.set(element, box);
			return box;
		}
		measured = new Map();
		for (const [element, rule] of elements.found) {
			if (!elements.seen.has(element) || !isShown(element)) continue;
			const cap = rule.cap;
			const box = boxOf(element);
			if (box.width <= 0 || box.height <= 0) continue;
			const isScrolled = moved.some(
				(container) =>
					container !== element && container.contains(element)
			);
			const { id, pile } = pileFor(element, { box, cap, isScrolled });
			measured.set(element, {
				id,
				x: box.left,
				y: box.top + (rule.isUnderBorder ? element.clientTop : 0),
				width: box.width,
				...clipOf(scrollersOf(element), cap, boxOf),
				pile,
				isCard: rule.isCard === true,
			});
		}
		return [...measured.values()];
	}

	/** The containers that moved far enough since their last shed to shake the
	 * things inside them. */
	function takeScrolls(): Scroll[] {
		return scrolled.take().map(([container, distance]) => ({
			distance,
			ledges: ledgesInside(measured, container),
		}));
	}

	const listening = new AbortController();
	listenForMovement(
		options,
		{
			scroll(target) {
				scrolled.record(target);
			},
			resize() {
				// A breakpoint may change which elements scroll.
				scrollers = new WeakMap();
			},
		},
		listening.signal
	);

	return {
		measure,
		ledgeOf: (target: Element) => closestLedge(measured, target),
		takeScrolls,
		dispose(): void {
			listening.abort();
			elements.dispose();
		},
	};
}
