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
