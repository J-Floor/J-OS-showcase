import { type InvalidJson, parseJson } from "@j-os/result";
import { err, ok, type Result } from "neverthrow";
import type { Plugin, Rollup } from "vite";

const MANIFEST_ASSET = "manifest.webmanifest";

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The manifest JSON without its `theme_color` key. */
export function withoutThemeColor(
	manifestJson: string
): Result<string, InvalidJson | "NotAnObject"> {
	return parseJson(manifestJson).andThen((manifest) => {
		if (!isObject(manifest)) return err("NotAnObject" as const);
		delete manifest["theme_color"];
		return ok(JSON.stringify(manifest));
	});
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
