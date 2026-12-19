import { codeHealthCoverage } from "@j-os/config-vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		coverage: codeHealthCoverage({
			include: ["src/**/*.{ts,tsx}"],
			exclude: ["src/test-helpers.ts"],
		}),
	},
});
