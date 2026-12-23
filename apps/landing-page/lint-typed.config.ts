import { definePackage } from "@j-os/lint-typed/define";

export const lintScope = definePackage({
	files: ["{src,functions}/**/*.{ts,tsx}", "scripts/**/*.{mjs,ts}"],
});
