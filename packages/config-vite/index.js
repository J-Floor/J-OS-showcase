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
