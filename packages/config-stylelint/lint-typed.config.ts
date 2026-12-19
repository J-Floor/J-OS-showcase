import { definePackage } from "@j-os/lint-typed/define";

export const lintScope = definePackage({
	files: ["src/**/*.ts", "chrome76.testing.ts", "lint-typed.config.ts"],
});
