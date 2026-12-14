/**
 * Layout doubles for the windowed listboxes (Select, Combobox). jsdom lays
 * nothing out and keeps no scroll offset, so these stubs give a popup a
 * 300px scroll box of 40px rows: what the window core needs to window.
 * Shared by the design system's tests. Not exported from the package.
 */
import { vi } from "vitest";

/** The zag scope of the popup under test. */
type ListboxScope = "select" | "combobox";

/** The long list the windowed listbox tests render: values v0 to v299. */
export const people = Array.from({ length: 300 }, (_, index) => ({
	value: `v${String(index)}`,
	label: `Person ${String(index)}`,
}));

const ROW_HEIGHT = 40;
const VIEWPORT_HEIGHT = 300;

// jsdom workaround: zag calls `scrollContentToTop` -> element.scrollTo when a
// listbox opens, and jsdom doesn't implement Element.prototype.scrollTo.
function noopScrollTo(): void {
	// jsdom has no scrolling; the stubs below cover what a test needs.
}
if (!(Element.prototype as { scrollTo?: unknown }).scrollTo) {
	Element.prototype.scrollTo = noopScrollTo;
}

/** jsdom keeps no scroll offset, so a scroll is stored here and reported the
 *  way a browser does: a `scroll` event the virtualiser listens for. */
const scrollOffsets = new WeakMap<Element, number>();

/**
 * The height a browser would give the list: its two spacers and every
 * rendered row. The virtualiser's furthest offset is this minus the viewport.
 */
function contentScrollHeight(content: HTMLElement): number {
	const list = content.querySelector<HTMLElement>('[data-part="list"]');
	if (!list) return 0;
	const rows = list.querySelectorAll("[data-index]").length;
	const pads = ["--options-pad-top", "--options-pad-bottom"].map(
		(name) => Number.parseFloat(list.style.getPropertyValue(name)) || 0
	);
	return (pads[0] ?? 0) + (pads[1] ?? 0) + rows * ROW_HEIGHT;
}

/** Stubs the layout of `scope`'s popup content. Undo with
 *  `restoreListboxLayout` after each test. */
export function stubListboxLayout(scope: ListboxScope): void {
	function isContent(element: Element): boolean {
		return (
			element.getAttribute("data-scope") === scope &&
			element.getAttribute("data-part") === "content"
		);
	}

	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe(): void {}
			unobserve(): void {}
			disconnect(): void {}
		}
	);
	const realGetComputedStyle = window.getComputedStyle.bind(window);
	vi.spyOn(window, "getComputedStyle").mockImplementation(
		(element: Element, pseudo?: string | null) => {
			const style = realGetComputedStyle(element, pseudo);
			if (!isContent(element)) return style;
			return new Proxy(style, {
				get(target, property) {
					if (property === "overflowY") return "auto";
					const value: unknown = Reflect.get(target, property);
					if (typeof value !== "function") return value;
					// bind returns `any`: held as unknown, never used as one.
					const bound: unknown = value.bind(target);
					return bound;
				},
			});
		}
	);
	Object.defineProperty(HTMLElement.prototype, "scrollTop", {
		configurable: true,
		get(this: HTMLElement) {
			return scrollOffsets.get(this) ?? 0;
		},
		set(this: HTMLElement, value: number) {
			scrollOffsets.set(this, value);
		},
	});
	Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
		configurable: true,
		get(this: HTMLElement) {
			return isContent(this) ? contentScrollHeight(this) : 0;
		},
	});
	Element.prototype.scrollTo = function (
		this: Element,
		options?: ScrollToOptions | number
	): void {
		const top = typeof options === "number" ? options : (options?.top ?? 0);
		this.scrollTop = top;
		this.dispatchEvent(new Event("scroll"));
	};
	Object.defineProperty(HTMLElement.prototype, "clientHeight", {
		configurable: true,
		get(this: HTMLElement) {
			return isContent(this) ? VIEWPORT_HEIGHT : 0;
		},
	});
	vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
		function (this: Element): DOMRect {
			let height = 0;
			if (isContent(this)) height = VIEWPORT_HEIGHT;
			else if (this.hasAttribute("data-index")) height = ROW_HEIGHT;
			return {
				x: 0,
				y: 0,
				top: 0,
				left: 0,
				right: 0,
				bottom: height,
				width: height === 0 ? 0 : VIEWPORT_HEIGHT,
				height,
				toJSON: () => ({}),
			};
		}
	);
}

/** Removes the stubs `stubListboxLayout` installed. */
export function restoreListboxLayout(): void {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	Reflect.deleteProperty(HTMLElement.prototype, "clientHeight");
	Reflect.deleteProperty(HTMLElement.prototype, "scrollTop");
	Reflect.deleteProperty(HTMLElement.prototype, "scrollHeight");
	Element.prototype.scrollTo = noopScrollTo;
}
