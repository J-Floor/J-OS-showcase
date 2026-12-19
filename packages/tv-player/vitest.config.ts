import { codeHealthCoverage } from "@j-os/config-vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		environment: "happy-dom",
		coverage: codeHealthCoverage({ include: ["src/**/*.{ts,tsx}"] }),
		globals: true,
		setupFiles: ["src/chrome76.setup.ts"],
	},
});
