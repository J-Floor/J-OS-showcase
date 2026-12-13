// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { Rollup } from "vite";

import { CLI_ENDPOINTS_ASSET, cliEndpointsPlugin } from "./cliEndpoints.ts";

function run(env: Record<string, string | undefined>) {
	const emitted: unknown[] = [];
	const warn = vi.fn();
	const context = {
		emitFile: (asset: unknown) => {
			emitted.push(asset);
			return "";
		},
		warn,
	};
	const plugin = cliEndpointsPlugin(env);
	const generate = plugin.generateBundle as (
		this: Rollup.PluginContext
	) => void;
	generate.call(context as unknown as Rollup.PluginContext);
	return { emitted, warn };
}

describe("cliEndpointsPlugin", () => {
	it("publishes the build's Convex URLs as jfloor-cli.json", () => {
		const { emitted, warn } = run({
			VITE_CONVEX_URL: "https://example.convex.cloud",
			VITE_CONVEX_SITE_URL: "https://example.convex.site",
		});
		expect(warn).not.toHaveBeenCalled();
		expect(emitted).toEqual([
			{
				type: "asset",
				fileName: CLI_ENDPOINTS_ASSET,
				source:
					'{"convexUrl":"https://example.convex.cloud","siteUrl":"https://example.convex.site"}\n',
			},
		]);
	});

	it("writes nothing and warns when either URL is missing", () => {
		const { emitted, warn } = run({ VITE_CONVEX_URL: "https://example.convex.cloud" });
		expect(emitted).toEqual([]);
		expect(warn).toHaveBeenCalledOnce();
	});
});
