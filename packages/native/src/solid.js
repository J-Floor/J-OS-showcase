/**
 * The Solid 1.x JSX transform on the native compiler (J-Floor
 * solid-1x-compiler), with the options babel-preset-solid 1.9.12 and
 * babel-plugin-jsx-dom-expressions 0.40.7 apply under vite-plugin-solid.
 * vite-plugin-solid (patched) picks generate/hydratable per module and calls
 * `compileSolid`.
 */
import { err, ok } from "neverthrow";

import { loadReleased } from "./index.js";

/** babel-plugin-jsx-dom-expressions 0.40.7 defaults, then the
 *  babel-preset-solid 1.9.12 overrides. Passed in full so the compiler's own
 *  defaults never decide anything (its `staticMarker` default differs). */
const SOLID_DEFAULTS = {
	moduleName: "solid-js/web",
	generate: "dom",
	hydratable: false,
	delegateEvents: true,
	delegatedEvents: [],
	builtIns: [
		"For",
		"Show",
		"Switch",
		"Match",
		"Suspense",
		"SuspenseList",
		"Portal",
		"Index",
		"Dynamic",
		"ErrorBoundary",
	],
	wrapConditionals: true,
	omitNestedClosingTags: false,
	omitLastClosingTag: true,
	omitQuotes: true,
	omitAttributeSpacing: true,
	contextToCustomElements: true,
	staticMarker: "@once",
	effectWrapper: "effect",
	memoWrapper: "memo",
	validate: true,
	inlineStyles: true,
};

/** Options 0.40.7 reads. `requireImportSource: false` (its default) is
 *  sent as "absent", which is how the compiler spells it. */
const SOLID_OPTIONS = new Set([
	...Object.keys(SOLID_DEFAULTS),
	"requireImportSource",
]);

/** Options vite-plugin-solid 2.11.17 may pass that 0.40.7 does not know
 *  (Babel ignores unknown plugin options): `omitServerOnlyTemplates` exists
 *  from 0.40.10. */
const IGNORED_OPTIONS = new Set(["omitServerOnlyTemplates"]);

/**
 * @param {Record<string, unknown>} options
 * @returns {import("neverthrow").Result<Record<string, unknown>, string>}
 */
export function compilerOptions(options) {
	/** @type {Record<string, unknown>} */
	const merged = { ...SOLID_DEFAULTS };
	for (const [key, value] of Object.entries(options)) {
		if (IGNORED_OPTIONS.has(key)) continue;
		if (!SOLID_OPTIONS.has(key)) {
			return err(
				`@j-os/native: the Solid compiler has no option "${key}"`
			);
		}
		if (key === "requireImportSource" && value === false) continue;
		merged[key] = value;
	}
	return ok(merged);
}

/**
 * Compiles one module. `map` is the source map object Vite expects.
 * @param {string} code
 * @param {string} filename
 * @param {Record<string, unknown>} options
 * @returns {{ code: string, map: unknown }}
 */
export function compileSolid(code, filename, options) {
	const merged = compilerOptions(options);
	// oxlint-disable-next-line no-throw -- a Vite transform reports an error only by throwing
	if (merged.isErr()) throw new Error(merged.error);
	const compiler = loadReleased("solid-compiler");
	// oxlint-disable-next-line no-throw -- a missing or mismatched compiler stops the build; there is no fallback
	if (compiler.isErr()) throw new Error(compiler.error);
	const { transform } =
		/** @type {{ transform: (code: string, options: object) => { code: string, map: string | null } }} */ (
			compiler.value
		);
	const result = transform(code, {
		...merged.value,
		filename,
		sourceMap: true,
	});
	return {
		code: result.code,
		map: result.map === null ? null : JSON.parse(result.map),
	};
}
