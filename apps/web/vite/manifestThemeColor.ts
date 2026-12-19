import type { InvalidJson } from "@j-os/result";
import { err, ok, type Result } from "neverthrow";
import type { Plugin, Rollup } from "vite";

import { viteHooks } from "./viteHooks.ts";

const MANIFEST_ASSET = "manifest.webmanifest";

/** The manifest JSON without its `theme_color` key, printed as
 *  `JSON.stringify` prints the parsed object (crates/jos-vite-hooks). */
export function withoutThemeColor(
	manifestJson: string
): Result<string, InvalidJson | "NotAnObject"> {
	const result = viteHooks().withoutThemeColor(manifestJson);
	if ("error" in result) return err(result.error);
	return ok(result.json);
}

/**
 * Removes `theme_color` from the generated web manifest. Without it, Android
 * colours an installed app's navigation bar from the phone's light or dark
 * setting. The PWA plugin fills in its own colour when the key is missing, so
 * the key is removed after the plugin writes the file, before the service
 * worker precaches it.
 */
export function manifestWithoutThemeColorPlugin(): Plugin {
	return {
		name: "j-os-manifest-without-theme-color",
		apply: "build",
		enforce: "post",
		generateBundle(_options, bundle: Rollup.OutputBundle) {
			const file = bundle[MANIFEST_ASSET];
			if (file?.type !== "asset" || typeof file.source !== "string")
				return;
			const result = withoutThemeColor(file.source);
			if (result.isErr()) {
				this.error(`${MANIFEST_ASSET}: ${result.error}`);
				return;
			}
			file.source = result.value;
		},
	};
}
