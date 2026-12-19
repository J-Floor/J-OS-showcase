import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { solidPlugin } from "@j-os/config-vite";
import { defineConfig } from "vite";

const here = dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ mode }) => ({
	root: here,
	plugins: [solidPlugin(mode)],
	resolve: {
		alias: {
			// Import components by their public package name, exactly like a consumer.
			"@j-os/design-system": resolve(here, "../src/index.ts"),
		},
	},
}));
