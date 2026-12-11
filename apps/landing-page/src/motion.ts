import { ignore } from "@j-os/result";
import { Result } from "neverthrow";

const presets = {
	reveal: { distance: 24, opacity: 0, duration: 900 },
	heading: { distance: 8, opacity: 0.9, duration: 520 },
	image: { distance: 12, opacity: 0.92, duration: 640 },
	row: { distance: 6, opacity: 0.9, duration: 380 },
};
const ROW_DELAY_STEP = 40;
const ROW_DELAY_MAX = 80;
const REVEAL_DELAY_STEP = 180;

/** Rows and reveals enter in a stagger by their `data-order`; other kinds start at once. */
export function entranceDelay(kind: string, order: string | undefined) {
	if (kind === "reveal") return Number(order ?? 0) * REVEAL_DELAY_STEP;
	return kind === "row"
		? Math.min(Number(order ?? 0) * ROW_DELAY_STEP, ROW_DELAY_MAX)
		: 0;
}

type Conditions = {
	isReducedMotion: boolean;
	hasHash: boolean;
	scrollY: number;
	hasObserver: boolean;
	hasAnimate: boolean;
};

/** Reduced motion, a deep link, a scrolled page or a browser without the APIs keep the static page. */
export function entrancesAllowed(conditions: Conditions) {
	return (
		!conditions.isReducedMotion &&
		!conditions.hasHash &&
		conditions.scrollY <= 0 &&
		conditions.hasObserver &&
		conditions.hasAnimate
	);
}

function enter(target: HTMLElement) {
	const kind = target.dataset.entrance as keyof typeof presets;
	const preset = presets[kind];
	return target.animate(
		[
			{
				opacity: preset.opacity,
				transform: `translateY(${preset.distance}px)`,
			},
			{ opacity: 1, transform: "translateY(0)" },
		],
		{
			duration: preset.duration,
			delay: entranceDelay(kind, target.dataset.order),
			// A reveal stays hidden through its delay.
			fill: "backwards",
			easing: "cubic-bezier(0.22, 1, 0.36, 1)",
		}
	);
}
// On a failure the visible baseline remains available.
const start = Result.fromThrowable(
	(running: Map<Element, Animation>, target: HTMLElement) => {
		const animation = enter(target);
		running.set(target, animation);
		void animation.finished
			.then(() => running.delete(target))
			.catch(() => {});
		return animation;
	}
);
function drop(running: Map<Element, Animation>, target: Element) {
	running.get(target)?.cancel();
	running.delete(target);
}
function watch(onEnter: (entries: IntersectionObserverEntry[]) => void) {
	const early = new IntersectionObserver(onEnter, {
		rootMargin: "0px 0px -32px 0px",
		threshold: 0,
	});
	// A reveal waits until its text is a quarter of the way up the screen.
	const late = new IntersectionObserver(onEnter, {
		rootMargin: "0px 0px -25% 0px",
		threshold: 0,
	});
	return {
		observe(target: HTMLElement) {
			const isReveal = target.dataset.entrance === "reveal";
			(isReveal ? late : early).observe(target);
		},
		unobserve(target: Element) {
			early.unobserve(target);
			late.unobserve(target);
		},
		disconnect() {
			early.disconnect();
			late.disconnect();
		},
	};
}
export function enhanceEntrances(root: HTMLElement) {
	const reduced = matchMedia("(prefers-reduced-motion: reduce)");
	if (
		!entrancesAllowed({
			isReducedMotion: reduced.matches,
			hasHash: Boolean(location.hash),
			scrollY: window.scrollY,
			hasObserver: "IntersectionObserver" in window,
			hasAnimate: "animate" in Element.prototype,
		})
	)
		return () => {};
	const running = new Map<Element, Animation>();
	function settle() {
		running.forEach((animation) => {
			animation.cancel();
		});
		running.clear();
	}
	function onEnter(entries: IntersectionObserverEntry[]) {
		for (const entry of entries) {
			if (!entry.isIntersecting) continue;
			const target = entry.target as HTMLElement;
			watcher.unobserve(target);
			if (
				reduced.matches ||
				target.matches(":focus-within") ||
				document.hidden
			) {
				drop(running, target);
				continue;
			}
			const held = running.get(target);
			if (held) held.play();
			else ignore(start(running, target));
		}
	}
	const watcher = watch(onEnter);
	root.querySelectorAll<HTMLElement>("[data-entrance]").forEach((target) => {
		// Held on its first frame, so the text never shows before it reveals.
		if (target.dataset.entrance === "reveal") {
			const prepared = start(running, target);
			if (prepared.isOk()) prepared.value.pause();
		}
		watcher.observe(target);
	});
	function focus(event: FocusEvent) {
		const target =
			event.target instanceof Element
				? event.target.closest("[data-entrance]")
				: null;
		if (!target) return;
		watcher.unobserve(target);
		drop(running, target);
	}
	function hide() {
		if (document.hidden) settle();
	}
	function preference() {
		watcher.disconnect();
		settle();
	}
	root.addEventListener("focusin", focus);
	document.addEventListener("visibilitychange", hide);
	reduced.addEventListener("change", preference);
	window.addEventListener("beforeprint", preference);
	return () => {
		watcher.disconnect();
		settle();
		root.removeEventListener("focusin", focus);
		document.removeEventListener("visibilitychange", hide);
		reduced.removeEventListener("change", preference);
		window.removeEventListener("beforeprint", preference);
	};
}
