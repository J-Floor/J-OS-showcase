import compat from "eslint-plugin-compat";

import { RESTRICTED_PROPERTIES, UNSAFE_UNWRAP_RESTRICTIONS } from "./index.js";

const CHROME_76 = "The Tizen TV runs Chrome 76, which lacks this API.";

/**
 * DOM APIs the Tizen TV (Chrome 76) lacks and nothing polyfills. The build
 * polyfills the ECMAScript APIs the code uses (apps/tv vite.config.ts, core-js
 * through @vitejs/plugin-legacy), and compat/compat reports the globals and
 * statics its data knows. What is left here is absent from both, so one of
 * these throws on the TV and passes every test.
 * - `object` and `property` feed no-restricted-properties.
 * - `owners` are the runtime prototypes or constructors the test setup
 *   (src/chrome76.setup.ts) removes the API from, so a test fails where the TV
 *   would throw.
 * Each entry is pinned by a fixture that checks compat/compat stays silent on
 * it (chrome76.testing.ts), so a plugin upgrade that starts covering one is
 * noticed and the entry can go.
 * Shared by apps/tv and packages/tv-player so the two lists cannot drift.
 */
export const chrome76DomApis = [
	{
		property: "replaceChildren",
		owners: [
			"Element.prototype",
			"Document.prototype",
			"DocumentFragment.prototype",
		],
		message: `${CHROME_76} Use el.textContent = "" then el.append(...).`,
	},
	{
		object: "AbortSignal",
		property: "timeout",
		owners: ["AbortSignal"],
		message: `${CHROME_76} Use an AbortController and setTimeout.`,
	},
	{
		object: "AbortSignal",
		property: "any",
		owners: ["AbortSignal"],
		message: CHROME_76,
	},
	{
		property: "showModal",
		owners: ["HTMLDialogElement.prototype"],
		message: CHROME_76,
	},
	{
		property: "requestSubmit",
		owners: ["HTMLFormElement.prototype"],
		message: CHROME_76,
	},
	{
		object: "document",
		property: "startViewTransition",
		owners: ["Document.prototype"],
		message: "No View Transitions API on the TV.",
	},
	// core-js does not polyfill it and compat/compat only sees a bare `crypto.randomUUID()`.
	{
		property: "randomUUID",
		owners: ["Crypto.prototype"],
		message: CHROME_76,
	},
];

const chrome76Properties = chrome76DomApis.map(
	({ object, property, message }) => ({ object, property, message })
);

/**
 * The ECMAScript and web APIs the build polyfills, in the names compat/compat
 * uses (instance methods as `Array.at`). Derived from core-js-compat's module
 * list for chrome 76 (the modules the legacy plugin's polyfill chunk can load)
 * intersected with the APIs compat/compat reports for Chrome 76. Without this
 * setting lint rejects code the build makes work.
 */
const chrome76Polyfills = [
	"Object.hasOwn",
	"Object.groupBy",
	"Map.groupBy",
	"Promise.any",
	"Promise.try",
	"Promise.withResolvers",
	"Array.fromAsync",
	"structuredClone",
	"Array.at",
	"Array.findLast",
	"Array.findLastIndex",
	"Array.toReversed",
	"Array.toSorted",
	"Array.toSpliced",
	"Array.with",
	"String.at",
	"String.replaceAll",
	"String.isWellFormed",
	"String.toWellFormed",
];

/**
 * Flat-config block both TV packages spread: compat/compat reads the
 * browserslist in each package.json (chrome 76); the list above owns the rest.
 * Tests are exempt; src/chrome76.setup.ts removes the DOM APIs from the test
 * runtime.
 */
export const chrome76Config = [
	{
		files: ["src/**/*.ts"],
		ignores: ["src/**/*.test.ts"],
		plugins: { compat },
		settings: { polyfills: chrome76Polyfills },
		rules: {
			"compat/compat": "error",
			// This list replaces the shared one for these files, so it repeats it.
			"no-restricted-properties": [
				"error",
				...RESTRICTED_PROPERTIES,
				...UNSAFE_UNWRAP_RESTRICTIONS,
				...chrome76Properties,
			],
		},
	},
];
