/** `target` and its ancestors, up to `root`. */
function pathTo(target: EventTarget | null, root: HTMLElement): Element[] {
	const path: Element[] = [];
	for (
		let element = target instanceof Element ? target : null;
		element;
		element = element === root ? null : element.parentElement
	)
		path.push(element);
	return path;
}

function scrollPosition(target: EventTarget): number | undefined {
	if (target === document) return window.scrollY;
	return target instanceof Element ? target.scrollTop : undefined;
}

/** Whether `element` can still scroll `direction` (positive is down). A box
 *  that only overflows, by a pixel or more, cannot. */
function canScroll(element: Element, direction: number): boolean {
	const room =
		direction > 0
			? element.scrollHeight - element.clientHeight - element.scrollTop
			: element.scrollTop;
	if (room <= 0) return false;
	const { overflowY } = getComputedStyle(element);
	return overflowY === "auto" || overflowY === "scroll";
}

/** Tells `onTravel` what the page does under `root`, in pixels. A scroll gives
 *  the travel of the element that moved; a wheel or touch drag gives its own
 *  distance only when nothing under it can scroll. Returns what stops it. */
export function listenForMotion(
	root: HTMLElement,
	onTravel: (distance: number) => void
): () => void {
	const listening = new AbortController();
	const passive = { passive: true, signal: listening.signal };
	const positions = new WeakMap<EventTarget, number>();
	let lastTouch: { x: number; y: number } | undefined;

	/** Notes where each container stands before it scrolls, so its first
	 *  scroll event has a distance to give. */
	function notePositions(path: Element[]): void {
		for (const element of path)
			if (
				element.scrollHeight > element.clientHeight &&
				!positions.has(element)
			)
				positions.set(element, element.scrollTop);
	}

	/** A scroll that can happen reports itself through its scroll event. */
	function travelUnlessScrolled(path: Element[], distance: number): void {
		if (!path.some((element) => canScroll(element, distance)))
			onTravel(distance);
	}

	root.addEventListener(
		"scroll",
		(event) => {
			const target = event.target ?? root;
			const top = scrollPosition(target);
			if (top === undefined) return;
			const was = positions.get(target);
			positions.set(target, top);
			onTravel(was === undefined ? 0 : top - was);
		},
		{ passive: true, capture: true, signal: listening.signal }
	);
	root.addEventListener(
		"wheel",
		(event) => {
			const path = pathTo(event.target, root);
			notePositions(path);
			if (event.deltaY !== 0) travelUnlessScrolled(path, event.deltaY);
		},
		passive
	);
	root.addEventListener(
		"touchstart",
		(event) => {
			notePositions(pathTo(event.target, root));
			const touch = event.touches.item(0);
			lastTouch = touch
				? { x: touch.clientX, y: touch.clientY }
				: undefined;
		},
		passive
	);
	root.addEventListener(
		"touchmove",
		(event) => {
			const touch = event.touches.item(0);
			if (!touch || !lastTouch) return;
			const dx = touch.clientX - lastTouch.x;
			const dy = touch.clientY - lastTouch.y;
			lastTouch = { x: touch.clientX, y: touch.clientY };
			if (dy === 0 || Math.abs(dx) > Math.abs(dy)) return;
			// A finger moving up scrolls the content down.
			travelUnlessScrolled(pathTo(event.target, root), -dy);
		},
		passive
	);

	return () => {
		listening.abort();
	};
}
