import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { compileSolid } from "@j-os/native/solid";
import solid from "vite-plugin-solid";

/** Changes with every release of the native compilers that J-OS pins. */
const NATIVE_TOOLS_DIGEST = createHash("sha256")
	.update(readFileSync(new URL("../native/pin.json", import.meta.url)))
	.digest("hex");

/**
 * Vitest keeps transformed files on disk between runs, under a key that does not know the
 * native compilers. Without this, a test run after a compiler update reads what the old
 * compiler wrote.
 */
function nativeToolsCacheKeyPlugin() {
	return {
		name: "jos-native-tools-cache-key",
		/** @param {{ defineCacheKeyGenerator: (generator: () => string) => void }} vitest */
		configureVitest({ defineCacheKeyGenerator }) {
			defineCacheKeyGenerator(
				() => `jos-native-tools:${NATIVE_TOOLS_DIGEST}`
			);
		},
	};
}

/**
 * The Solid plugin, with hot reload off under test runs: solid-refresh breaks
 * in the DOM and edge-runtime test environments. Dev and build keep it on.
 * JSX compiles with the native Solid compiler (`@j-os/native/solid`); the
 * patched vite-plugin-solid refuses to run without it.
 */
export function solidPlugin(mode, options = {}) {
	return [
		solid({ hot: mode !== "test", compile: compileSolid, ...options }),
		nativeToolsCacheKeyPlugin(),
	].flat();
}

/**
 * Solid libraries that Vite test transforms must inline. A Solid library left
 * external loads Solid's server build, where listeners and effects silently do
 * nothing. vite-plugin-solid inlines only the libraries in the app's own
 * package.json, not those pulled in through the design system or another
 * dependency. Use it as `test.server.deps.inline`.
 */
export const solidTestInline = [
	/[\\/]node_modules[\\/](solid-js|@solidjs[\\/]|@solid-primitives[\\/]|@tanstack[\\/]solid-|@ark-ui[\\/]solid)/,
];

/**
 * The `test.coverage` block for a package. `turbo-test` collects raw V8
 * coverage via `TURBO_JOS_RUN` run units and `jos-coverage` reads `include`
 * and `exclude` from this block to score source files. Test files are always
 * excluded.
 * @param {{ include: string[], exclude?: string[] }} options
 */
export function codeHealthCoverage({ include, exclude = [] }) {
	return {
		provider: "v8",
		enabled: false,
		reporter: [],
		include,
		exclude: ["**/*.test.*", ...exclude],
	};
}

const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;

/**
 * @param {string} root
 * @param {string[]} directories
 * @returns {string[]}
 */
function mockingTestFiles(root, directories) {
	return directories.flatMap((directory) =>
		readdirSync(join(root, directory), {
			recursive: true,
			encoding: "utf8",
		})
			.filter(
				(file) => TEST_FILE.test(file) && !file.includes("node_modules")
			)
			.map((file) => join(directory, file))
			.filter((file) =>
				readFileSync(join(root, file), "utf8").includes("vi.mock(")
			)
	);
}

/**
 * Test projects that share workers between test files. A worker keeps its
 * module cache from one file to the next, which skips most per-file setup.
 * A file that calls `vi.mock` runs in its own worker: an earlier file may
 * already hold the real module, and the mock would never reach it. Files are
 * found by scanning `directories` (relative to `root`) on each run, so a new
 * mocking test needs no config change. Use it as `test.projects`.
 * @param {{ root: string, directories: string[] }} options
 */
export function sharedWorkerProjects({ root, directories }) {
	const mocking = mockingTestFiles(root, directories);
	const shared = {
		extends: true,
		test: {
			name: "shared",
			isolate: false,
			exclude: ["**/node_modules/**", ...mocking],
		},
	};
	if (mocking.length === 0) return [shared];
	return [
		shared,
		{
			extends: true,
			test: { name: "isolated", isolate: true, include: mocking },
		},
	];
}

export { usedFilesPlugin } from "./usedFiles.js";
