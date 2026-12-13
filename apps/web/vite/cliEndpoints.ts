import type { Plugin, Rollup } from "vite";

/** The public file the CLI reads to find this build's Convex deployment. */
export const CLI_ENDPOINTS_ASSET = "jfloor-cli.json";

const CONVEX_URL_KEY = "VITE_CONVEX_URL";
const CONVEX_SITE_URL_KEY = "VITE_CONVEX_SITE_URL";

// Keep in step with apps/cli/src/publishedEndpoints.ts: it reads this file and expects the
// `{ convexUrl, siteUrl }` shape written below.
/**
 * Publishes `jfloor-cli.json` at the app origin: the Convex cloud and site URLs
 * this build talks to. The CLI knows only the app's domain and reads these
 * from here, so no deployment name lives in the CLI source.
 */
export function cliEndpointsPlugin(env: Record<string, string | undefined>): Plugin {
	return {
		name: "j-os-cli-endpoints",
		apply: "build",
		generateBundle(this: Rollup.PluginContext) {
			const convexUrl = env[CONVEX_URL_KEY];
			const siteUrl = env[CONVEX_SITE_URL_KEY];
			if (!convexUrl || !siteUrl) {
				this.warn(
					`${CLI_ENDPOINTS_ASSET} not written: ${CONVEX_URL_KEY} and ${CONVEX_SITE_URL_KEY} must both be set.`
				);
				return;
			}
			this.emitFile({
				type: "asset",
				fileName: CLI_ENDPOINTS_ASSET,
				source: `${JSON.stringify({ convexUrl, siteUrl })}\n`,
			});
		},
	};
}
