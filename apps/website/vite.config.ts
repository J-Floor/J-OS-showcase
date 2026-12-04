import { defineConfig } from "vitest/config";
import { solidPlugin, solidTestInline } from "@j-os/config-vite";
export default defineConfig(({ mode }) => ({
	plugins: [solidPlugin(mode, { ssr: true })],
	resolve: { conditions: ["browser"] },
	test: {
		environment: "jsdom",
		server: { deps: { inline: solidTestInline } },
	},
	build: { target: "es2022" },
}));
