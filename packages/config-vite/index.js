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

const codeHealthRuns = process.env.CODE_HEALTH === "1";

/**
 * Test reporters for the sharded PR run that feeds the Code health job. Use
 * it as `test.reporters`. It is unset outside that run (`CODE_HEALTH=1`), so
 * Vitest keeps its own default reporters.
 */
export const codeHealthReporters = codeHealthRuns
	? [
			"default",
			...(process.env.GITHUB_ACTIONS === "true"
				? ["github-actions"]
				: []),
			"blob",
		]
	: undefined;

/**
 * Coverage switches for the same run. The shards only write blobs, and the
 * Code health job merges them into the coverage report, so a shard turns
 * coverage on without a reporter. Any other run writes lcov. Spread it into
 * `test.coverage` next to the package's own provider, include and exclude.
 */
export const codeHealthCoverage = {
	enabled: codeHealthRuns,
	reporter: codeHealthRuns ? [] : ["lcov"],
};
