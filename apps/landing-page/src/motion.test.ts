import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { enhanceEntrances, entranceDelay, entrancesAllowed } from "./motion.ts";

type ObserverCallback = (
	entries: { isIntersecting: boolean; target: Element }[]
) => void;

let isReduced: boolean;
let notifyPreference: () => void;
let report: ObserverCallback | undefined;
let unobserve: ReturnType<typeof vi.fn>;
let disconnect: ReturnType<typeof vi.fn>;
let cancel: ReturnType<typeof vi.fn>;
let animate: ReturnType<typeof vi.fn>;
let root: HTMLElement;
let stopEntrances: (() => void) | undefined;

beforeEach(() => {
	report = undefined;
	isReduced = false;
	unobserve = vi.fn();
	disconnect = vi.fn();
	cancel = vi.fn();
	animate = vi.fn(() => ({ cancel, finished: Promise.resolve() }));
	vi.stubGlobal("matchMedia", () => ({
		get matches() {
			return isReduced;
		},
		addEventListener: (_event: string, callback: () => void) => {
			notifyPreference = callback;
		},
		removeEventListener: vi.fn(),
	}));
	vi.stubGlobal(
		"IntersectionObserver",
		class {
			constructor(callback: ObserverCallback) {
				report = callback;
			}
			observe = vi.fn();
			unobserve = unobserve;
			disconnect = disconnect;
		}
	);
	Element.prototype.animate =
		animate as unknown as typeof Element.prototype.animate;
	window.history.replaceState(null, "", "/");
	root = document.createElement("main");
	root.innerHTML =
		'<h2 data-entrance="heading" id="a" tabindex="0"></h2><p data-entrance="row" data-order="3" id="b"></p>';
	document.body.append(root);
});
afterEach(() => {
	stopEntrances?.();
	stopEntrances = undefined;
	document.body.replaceChildren();
	vi.unstubAllGlobals();
	// @ts-expect-error -- remove the stub installed for the test
	delete Element.prototype.animate;
});

describe("entranceDelay", () => {
	it("staggers rows by order up to a cap and starts other kinds at once", () => {
		expect(entranceDelay("row", "1")).toBe(40);
		expect(entranceDelay("row", "5")).toBe(80);
		expect(entranceDelay("row", undefined)).toBe(0);
		expect(entranceDelay("heading", "5")).toBe(0);
	});
});

describe("entrancesAllowed", () => {
	it("allows motion only on an untouched top-of-page load with the browser APIs", () => {
		const base = {
			isReducedMotion: false,
			hasHash: false,
			scrollY: 0,
			hasObserver: true,
			hasAnimate: true,
		};
		expect(entrancesAllowed(base)).toBe(true);
		expect(entrancesAllowed({ ...base, isReducedMotion: true })).toBe(
			false
		);
		expect(entrancesAllowed({ ...base, hasHash: true })).toBe(false);
		expect(entrancesAllowed({ ...base, scrollY: 10 })).toBe(false);
		expect(entrancesAllowed({ ...base, hasObserver: false })).toBe(false);
		expect(entrancesAllowed({ ...base, hasAnimate: false })).toBe(false);
	});
});

describe("enhanceEntrances", () => {
	it("does nothing under reduced motion or with a hash in the address", () => {
		isReduced = true;
		stopEntrances = enhanceEntrances(root);
		expect(report).toBeUndefined();
		window.history.replaceState(null, "", "/#section");
		isReduced = false;
		stopEntrances = enhanceEntrances(root);
		expect(report).toBeUndefined();
	});
	it("animates an element once when it scrolls into view", () => {
		stopEntrances = enhanceEntrances(root);
		const row = root.querySelector("#b")!;
		report!([
			{ isIntersecting: false, target: row },
			{ isIntersecting: true, target: row },
		]);
		expect(unobserve).toHaveBeenCalledWith(row);
		expect(animate).toHaveBeenCalledTimes(1);
		expect(animate.mock.calls[0][1]).toMatchObject({ delay: 80 });
	});
	it("holds a reveal hidden until its text is well up the screen", () => {
		const play = vi.fn();
		const pause = vi.fn();
		animate.mockImplementation(() => ({
			play,
			pause,
			cancel,
			finished: new Promise(() => {}),
		}));
		const margins = new Map<Element, string | undefined>();
		vi.stubGlobal(
			"IntersectionObserver",
			class {
				margin: string | undefined;
				constructor(
					callback: ObserverCallback,
					options?: IntersectionObserverInit
				) {
					report = callback;
					this.margin = options?.rootMargin;
				}
				observe = (target: Element) => margins.set(target, this.margin);
				unobserve = unobserve;
				disconnect = disconnect;
			}
		);
		root.innerHTML = '<p data-entrance="reveal" data-order="1"></p>';
		const text = root.querySelector("p")!;

		stopEntrances = enhanceEntrances(root);

		expect(animate.mock.calls[0][1]).toMatchObject({
			delay: 180,
			fill: "backwards",
		});
		expect(pause).toHaveBeenCalled();
		expect(play).not.toHaveBeenCalled();
		expect(margins.get(text)).toBe("0px 0px -25% 0px");

		report!([{ isIntersecting: true, target: text }]);

		expect(play).toHaveBeenCalled();
		expect(animate).toHaveBeenCalledTimes(1);
	});
	it("skips an element that holds focus", () => {
		stopEntrances = enhanceEntrances(root);
		const heading = root.querySelector<HTMLElement>("#a")!;
		heading.focus();
		report!([{ isIntersecting: true, target: heading }]);
		expect(animate).not.toHaveBeenCalled();
	});
	it("keeps the static page when the animation cannot start", () => {
		animate.mockImplementation(() => {
			throw new Error("unsupported");
		});
		stopEntrances = enhanceEntrances(root);
		expect(() => {
			report!([
				{ isIntersecting: true, target: root.querySelector("#b")! },
			]);
		}).not.toThrow();
	});
	it("cancels a running animation when focus enters its element", () => {
		stopEntrances = enhanceEntrances(root);
		const heading = root.querySelector<HTMLElement>("#a")!;
		report!([{ isIntersecting: true, target: heading }]);
		heading.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
		expect(cancel).toHaveBeenCalledTimes(1);
		root.dispatchEvent(new FocusEvent("focusin"));
		expect(cancel).toHaveBeenCalledTimes(1);
	});
	it("settles running animations and stops observing on print and cleanup", () => {
		stopEntrances = enhanceEntrances(root);
		report!([{ isIntersecting: true, target: root.querySelector("#b")! }]);
		window.dispatchEvent(new Event("beforeprint"));
		expect(cancel).toHaveBeenCalledTimes(1);
		expect(disconnect).toHaveBeenCalledTimes(2);
		notifyPreference();
		stopEntrances();
		stopEntrances = undefined;
		expect(disconnect).toHaveBeenCalledTimes(6);
	});
});
