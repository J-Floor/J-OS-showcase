import { definePackage } from "@j-os/lint-typed/define";

export const lintScope = definePackage({
	files: ["src/**/*.{ts,tsx}", "scripts/**/*.mjs"],
});
