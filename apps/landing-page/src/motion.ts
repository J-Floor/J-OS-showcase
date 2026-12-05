import { ignore } from "@j-os/result";
import { Result } from "neverthrow";

const presets = {
	heading: { distance: 8, opacity: 0.9, duration: 520 },
	image: { distance: 12, opacity: 0.92, duration: 640 },
	row: { distance: 6, opacity: 0.9, duration: 380 },
};
const ROW_DELAY_STEP = 40;
const ROW_DELAY_MAX = 80;

/** Rows enter in a short stagger by their `data-order`; other kinds start at once. */
export function entranceDelay(kind: string, order: string | undefined) {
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
			easing: "cubic-bezier(0.22, 1, 0.36, 1)",
		}
	);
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
	const play = Result.fromThrowable((target: HTMLElement) => {
		const animation = enter(target);
		running.set(target, animation);
		void animation.finished
			.then(() => running.delete(target))
			.catch(() => {});
	});
	const observer = new IntersectionObserver(
		(entries) => {
			for (const entry of entries) {
				if (!entry.isIntersecting) continue;
				const target = entry.target as HTMLElement;
				observer.unobserve(target);
				if (
					reduced.matches ||
					target.matches(":focus-within") ||
					document.hidden
				)
					continue;
				// On a failure the visible baseline remains available.
				ignore(play(target));
			}
		},
		{ rootMargin: "0px 0px -32px 0px", threshold: 0 }
	);
	root.querySelectorAll("[data-entrance]").forEach((target) => {
		observer.observe(target);
	});
	function focus(event: FocusEvent) {
		const target =
			event.target instanceof Element
				? event.target.closest("[data-entrance]")
				: null;
		if (!target) return;
		observer.unobserve(target);
		running.get(target)?.cancel();
		running.delete(target);
	}
	function hide() {
		if (document.hidden) settle();
	}
	function preference() {
		observer.disconnect();
		settle();
	}
	root.addEventListener("focusin", focus);
	document.addEventListener("visibilitychange", hide);
	reduced.addEventListener("change", preference);
	window.addEventListener("beforeprint", preference);
	return () => {
		observer.disconnect();
		settle();
		root.removeEventListener("focusin", focus);
		document.removeEventListener("visibilitychange", hide);
		reduced.removeEventListener("change", preference);
		window.removeEventListener("beforeprint", preference);
	};
}
