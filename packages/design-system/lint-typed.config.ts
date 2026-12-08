import { definePackage, TEST_FILE_GLOBS } from "@j-os/lint-typed/define";

export const lintScope = definePackage({
	files: ["src/**/*.{ts,tsx}", "demo/**/*.{ts,tsx}", "scripts/**/*.ts"],
	groups: [
		{
			files: ["src/**/*.{ts,tsx}"],
			ignores: TEST_FILE_GLOBS,
			rules: { "no-backend-id-access": "error" },
		},
	],
});
