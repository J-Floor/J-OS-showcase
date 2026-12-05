import { defineConfig } from "vitest/config";
import { codeHealthCoverage, codeHealthReporters } from "@j-os/config-vite";

export default defineConfig({
	test: {
		reporters: codeHealthReporters,
		coverage: codeHealthCoverage({
			include: ["src/**/*.{ts,tsx}"],
			exclude: ["src/test-helpers.ts"],
		}),
	},
});
