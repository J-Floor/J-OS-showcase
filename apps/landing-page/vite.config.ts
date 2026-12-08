import {
	codeHealthCoverage,
	codeHealthReporters,
	solidPlugin,
	solidTestInline,
} from "@j-os/config-vite";
import { defineConfig } from "vitest/config";
export default defineConfig(({ mode }) => ({
	plugins: [solidPlugin(mode, { ssr: true })],
	resolve: { conditions: ["browser"] },
	test: {
		environment: "jsdom",
		reporters: codeHealthReporters,
		coverage: codeHealthCoverage({ include: ["src/**/*.{ts,tsx}"] }),
		server: { deps: { inline: solidTestInline } },
	},
	build: { target: "es2022" },
}));
