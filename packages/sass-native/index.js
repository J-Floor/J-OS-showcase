/**
 * `sass` for this repository: sasso's native engine. Vite's Sass loader
 * imports the `sass` package it resolves from the project root, which is
 * this one; the design system's tests import it directly. The engine is the
 * pinned stanlrt/sasso release that @j-os/native checks before loading; when
 * it is missing or does not match, importing this module fails.
 */
import { loadReleased } from "@j-os/native";

const loaded = loadReleased("sasso");
// oxlint-disable-next-line no-throw -- a missing or mismatched engine must stop the build or test; there is no other Sass
if (loaded.isErr()) throw new Error(loaded.error);

const sasso = /** @type {Record<string, unknown>} */ (loaded.value);

export const {
	compile,
	compileAsync,
	compileString,
	compileStringAsync,
	initCompiler,
	initAsyncCompiler,
	info,
	Exception,
	Logger,
} = sasso;
// oxlint-disable-next-line import/no-default-export -- Vite imports sass as a default export
export default sasso.default;
