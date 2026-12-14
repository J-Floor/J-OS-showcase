import { cleanup } from "@solidjs/testing-library";

import { setDeferredImmediate } from "./src/components/Deferred/Deferred.tsx";
import { resetTodayClockForTests } from "./src/components/Timeline/timelineDay.ts";

// The timeline day headers share one clock per module. A shared worker keeps
// modules between files, so every test starts and ends without one.
beforeEach(resetTodayClockForTests);
afterEach(resetTodayClockForTests);

// @solidjs/testing-library registers its own afterEach(cleanup) at import time.
// With isolate: false the module is cached, so only the first file gets that hook.
// Register it here, in the setup file, which runs once per test file.
afterEach(() => {
	cleanup();
	// Tests that write document.body directly (innerHTML) leave their nodes behind.
	document.body.replaceChildren();
});

// A shared worker keeps the window from one test file to the next. Undo what
// a file may leave on it, as a fresh worker would: spies and stubbed globals,
// a faked View Transitions API, and attributes that overlays set on <html>
// and <body> (scroll lock, inert, pointer-events).
afterAll(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	Reflect.deleteProperty(document, "startViewTransition");
	for (const element of [document.documentElement, document.body]) {
		for (const name of element.getAttributeNames()) {
			element.removeAttribute(name);
		}
	}
});

// jsdom has no ResizeObserver; ark/zag's Tabs.Indicator observes the active tab
// to sync the sliding indicator rect. Stub it so component tests can mount.
class ResizeObserverStub {
	observe(): void {}
	unobserve(): void {}
	disconnect(): void {}
}

globalThis.ResizeObserver ??=
	ResizeObserverStub as unknown as typeof ResizeObserver;

// Tables and sheets defer their bodies by one paint in the browser. Tests
// assert synchronously on content, so render it at once here. Deferred's own
// test turns this off locally.
setDeferredImmediate(true);

// jsdom has no canvas, and its `getContext` prints "Not implemented" on every
// call. Answer the way a canvas-less browser would, quietly: the table then
// sizes content columns from their headers, as designed.
HTMLCanvasElement.prototype.getContext = (() =>
	null) as typeof HTMLCanvasElement.prototype.getContext;
if (typeof OffscreenCanvas !== "undefined") {
	OffscreenCanvas.prototype.getContext = (() =>
		null) as typeof OffscreenCanvas.prototype.getContext;
}

// jsdom under Node has no reportError (Bun provides it); surfaceError uses it.
globalThis.reportError ??= (error: unknown) => {
	window.dispatchEvent(new ErrorEvent("error", { error }));
};
