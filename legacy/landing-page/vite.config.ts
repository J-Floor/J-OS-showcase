/// <reference types="vitest/config" />
import {
	codeHealthCoverage,
	codeHealthReporters,
	solidPlugin,
	solidTestInline,
} from "@j-os/config-vite";
import { defineConfig } from "vite";

export default defineConfig(({ mode }) => ({
	// `ssr: true` compiles hydratable output: pages are prerendered at build
	// time (scripts/prerender.mjs).
	plugins: [solidPlugin(mode, { ssr: mode !== "test" })],
	test: {
		environment: "jsdom",
		reporters: codeHealthReporters,
		coverage: codeHealthCoverage({ include: ["src/**/*.{ts,tsx}"] }),
		maxWorkers: "100%",
		setupFiles: ["./src/test-setup.ts"],
		server: { deps: { inline: solidTestInline } },
	},
}));
