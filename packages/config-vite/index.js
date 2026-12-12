import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import solid from "vite-plugin-solid";

/**
 * The Solid plugin, with hot reload off under Vitest: solid-refresh breaks in
 * the jsdom and edge-runtime test environments. Dev and build keep it on.
 */
export function solidPlugin(mode, options = {}) {
	return solid({ hot: mode !== "test", ...options });
}

/**
 * Solid libraries that Vitest must inline. A Solid library left external
 * loads Solid's server build, where listeners and effects silently do
 * nothing. vite-plugin-solid inlines only the libraries in the app's own
 * package.json, not those pulled in through the design system or another
 * dependency. Use it as `test.server.deps.inline`.
 */
export const solidTestInline = [
	/[\\/]node_modules[\\/](solid-js|@solidjs[\\/]|@solid-primitives[\\/]|@tanstack[\\/]solid-|@ark-ui[\\/]solid)/,
];

const isCodeHealthRun = process.env.CODE_HEALTH === "1";

/**
 * Test reporters for the sharded run that feeds the Code health job. Spread it
 * into `test`. Outside that run (`CODE_HEALTH=1`) it is empty, so Vitest keeps
 * its own default reporters.
 */
export const codeHealthReporting = isCodeHealthRun
	? {
			reporters: [
				"default",
				...(process.env.GITHUB_ACTIONS === "true"
					? ["github-actions"]
					: []),
				"blob",
			],
		}
	: {};

/**
 * The `test.coverage` block for a package. A Code health shard turns coverage
 * on without a reporter and only writes blobs; the Code health job merges them
 * into the report. Any other run writes lcov. Test files are always excluded.
 * @param {{ include: string[], exclude?: string[] }} options
 */
export function codeHealthCoverage({ include, exclude = [] }) {
	return {
		provider: "v8",
		enabled: isCodeHealthRun,
		reporter: isCodeHealthRun ? [] : ["lcov"],
		reportOnFailure: true,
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
 * Vitest projects that share workers between test files. A worker keeps its
 * module cache from one file to the next, which skips most per-file setup.
 * A file that calls `vi.mock` runs in its own worker: an earlier file may
 * already hold the real module, and the mock would never reach it. Files are
 * found by scanning `directories` (relative to `root`) on each run, so a new mocking
 * test needs no config change. Use it as `test.projects`.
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
