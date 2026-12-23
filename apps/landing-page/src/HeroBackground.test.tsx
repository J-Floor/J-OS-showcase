import { existsSync } from "node:fs";

import { cleanup, render, waitFor } from "@solidjs/testing-library";
import {
	afterEach,
	beforeEach,
	expect,
	it,
	vi,
	type MockInstance,
} from "vitest";

import { PHONE_QUERY } from "./breakpoints.ts";
import { HeroBackground } from "./HeroBackground.tsx";

let playSpy: MockInstance<() => Promise<void>>;
let pauseSpy: MockInstance<() => void>;
let isReduced = false;
let isPhone = false;
let change: () => void;
let intersect: (isVisible: boolean) => void;
beforeEach(() => {
	isReduced = false;
	isPhone = false;
	vi.stubGlobal("matchMedia", (query: string) => ({
		get matches() {
			return query === PHONE_QUERY ? isPhone : isReduced;
		},
		addEventListener: (_name: string, listener: () => void) => {
			change = listener;
		},
		removeEventListener: vi.fn(),
	}));
	vi.stubGlobal(
		"IntersectionObserver",
		class {
			constructor(
				callback: (entries: { isIntersecting: boolean }[]) => void
			) {
				intersect = (isVisible) => {
					callback([{ isIntersecting: isVisible }]);
				};
			}
			observe() {}
			disconnect() {}
		}
	);
	playSpy = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
	pauseSpy = vi
		.spyOn(HTMLMediaElement.prototype, "pause")
		.mockImplementation(() => {});
});
afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});
it("does not load video bytes for reduced motion", () => {
	isReduced = true;
	const view = render(() => <HeroBackground />);
	intersect(true);
	expect(
		view.container.querySelector("video")!.getAttribute("src")
	).toBeNull();
	expect(playSpy).not.toHaveBeenCalled();
});
it("loops silently when visible, pausing offscreen and for reduced motion", async () => {
	const view = render(() => <HeroBackground />);
	const video = view.container.querySelector("video")!;
	intersect(true);
	await waitFor(() => {
		expect(playSpy).toHaveBeenCalled();
	});
	expect(video.loop).toBe(true);
	expect(video.muted).toBe(true);
	expect(view.container.querySelector("button")).toBeNull();
	pauseSpy.mockClear();
	intersect(false);
	expect(pauseSpy).toHaveBeenCalled();
	playSpy.mockClear();
	intersect(true);
	expect(playSpy).toHaveBeenCalledOnce();
	pauseSpy.mockClear();
	isReduced = true;
	change();
	expect(pauseSpy).toHaveBeenCalled();
});
it("keeps the poster available when autoplay is rejected", async () => {
	playSpy.mockRejectedValue(new Error("Autoplay unavailable"));
	const view = render(() => <HeroBackground />);
	intersect(true);
	await waitFor(() => {
		expect(playSpy).toHaveBeenCalled();
	});
	expect(view.container.querySelector("img")!.getAttribute("src")).toBe(
		"/assets/hero/poster.webp"
	);
});
it.each([
	["a phone", true, "probably", "background-720.av1.mp4"],
	["a laptop", false, "probably", "background-1080.av1.mp4"],
	["a phone without AV1", true, "", "background-720.mp4"],
	["a laptop without AV1", false, "", "background-1080.mp4"],
] as const)("gives %s its own video", (_name, phone, support, file) => {
	isPhone = phone;
	vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue(
		support
	);
	const view = render(() => <HeroBackground />);
	intersect(true);
	expect(view.container.querySelector("video")?.getAttribute("src")).toBe(
		`/assets/hero/${file}`
	);
	expect(existsSync(`public/assets/hero/${file}`)).toBe(true);
});
