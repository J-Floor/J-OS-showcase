import { describe, expect, it } from "bun:test";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

import { info } from "./index.js";

const REPO = resolve(import.meta.dirname, "..", "..");
const SHIM = join(import.meta.dirname, "index.js");
/** Every package whose build or tests compile Sass. */
const SASS_USERS = ["apps/web", "apps/landing-page", "packages/design-system"];

function resolveFrom(directory: string, specifier: string): string {
	return createRequire(join(REPO, directory, "package.json")).resolve(
		specifier
	);
}

describe("the sass module", () => {
	it("is this shim wherever Vite looks for it", () => {
		for (const user of SASS_USERS) {
			expect(resolveFrom(user, "sass")).toBe(SHIM);
			// Vite falls back to its own directory when the root has none.
			const vite = resolveFrom(user, "vite");
			expect(createRequire(vite).resolve("sass")).toBe(SHIM);
		}
	});

	it("leaves no sass-embedded for Vite to prefer", () => {
		for (const user of SASS_USERS) {
			expect(() => resolveFrom(user, "sass-embedded")).toThrow();
			const vite = resolveFrom(user, "vite");
			expect(() =>
				createRequire(vite).resolve("sass-embedded")
			).toThrow();
		}
	});

	it("runs sasso's native engine", () => {
		expect(info).toContain("sasso-native");
		expect(info).toContain("[Rust native]");
	});
});
