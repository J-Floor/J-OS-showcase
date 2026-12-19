import { loadSourceAddon } from "@j-os/native";

/** The jos-vite-hooks addon (crates/jos-vite-hooks): each call returns its
 *  value or an `error`. */
type ViteHooks = {
	injectImportMap(
		html: string,
		importMapJson: string
	): { html: string; cspSource: string } | { error: string };
	withoutThemeColor(
		manifestJson: string
	): { json: string } | { error: "InvalidJson" | "NotAnObject" };
};

/** The checked addon built from this checkout's crate. */
export function viteHooks(): ViteHooks {
	const loaded = loadSourceAddon("vite-hooks");
	// oxlint-disable-next-line no-throw -- a missing or stale addon must stop the build or test; there is no fallback
	if (loaded.isErr()) throw new Error(loaded.error);
	return loaded.value as ViteHooks;
}
