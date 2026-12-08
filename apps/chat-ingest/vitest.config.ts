import { codeHealthCoverage, codeHealthReporting } from "@j-os/config-vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		...codeHealthReporting,
		coverage: codeHealthCoverage({
			include: ["src/**/*.{ts,tsx}"],
			exclude: ["src/test-helpers.ts"],
		}),
	},
});
