// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vitest";

import { prefersReducedMotion } from "./prefersReducedMotion.ts";

const original = window.matchMedia;

afterEach(() => {
	window.matchMedia = original;
});

function mockMatches(isReduced: boolean) {
	window.matchMedia = vi.fn((query: string) => ({
		matches: isReduced,
		media: query,
	})) as unknown as typeof window.matchMedia;
}

test("is true when the visitor asks for reduced motion", () => {
	mockMatches(true);
	expect(prefersReducedMotion()).toBe(true);
	expect(window.matchMedia).toHaveBeenCalledWith(
		"(prefers-reduced-motion: reduce)"
	);
});

test("is false when the visitor does not", () => {
	mockMatches(false);
	expect(prefersReducedMotion()).toBe(false);
});

test("is false without window.matchMedia", () => {
	window.matchMedia = undefined as unknown as typeof window.matchMedia;
	expect(prefersReducedMotion()).toBe(false);
});
