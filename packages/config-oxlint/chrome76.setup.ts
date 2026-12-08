import { chrome76DomApis, resolveOwner } from "./chrome76.ts";

/**
 * Removes the DOM APIs the Tizen TV's Chrome 76 lacks from the test runtime, so
 * a test fails where the TV would throw. The list is the shared data file
 * (chrome76.data.json). The TV build polyfills the ECMAScript APIs the code uses
 * (core-js through @vitejs/plugin-legacy), so those stay: the test runner itself
 * uses them. Called from each TV package's src/chrome76.setup.ts.
 */
export function removeChrome76DomApis(): void {
	for (const { owners, property } of chrome76DomApis) {
		for (const owner of owners) {
			const target = resolveOwner(owner);
			// An owner this test runtime does not have has nothing to remove.
			if (target === undefined) continue;
			Object.defineProperty(target, property, {
				value: undefined,
				configurable: true,
				writable: true,
			});
		}
	}
}
