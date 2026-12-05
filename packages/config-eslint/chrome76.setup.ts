import { chrome76DomApis } from "./chrome76.js";

/**
 * Removes the DOM APIs the Tizen TV's Chrome 76 lacks from the test runtime, so
 * a test fails where the TV would throw. The list is shared with the lint
 * (chrome76.js). The TV build polyfills the ECMAScript APIs the code uses
 * (core-js through @vitejs/plugin-legacy), so those stay: the test runner itself
 * uses them. Called from each TV package's src/chrome76.setup.ts.
 */
export function removeChrome76DomApis(): void {
	for (const { owners, property } of chrome76DomApis) {
		for (const owner of owners) {
			const target: unknown = owner
				.split(".")
				.reduce<unknown>(
					(value, key) =>
						(value as Record<string, unknown> | undefined)?.[key],
					globalThis
				);
			if (target === undefined) continue;
			Object.defineProperty(target, property, {
				value: undefined,
				configurable: true,
				writable: true,
			});
		}
	}
}
