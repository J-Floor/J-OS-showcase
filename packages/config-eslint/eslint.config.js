// @ts-check

import baseEslintConfig from "@j-os/config-eslint";
import tseslint from "typescript-eslint";

export default tseslint.config(
	{
		ignores: ["index.js", "rules/fixtures/**"],
	},
	...baseEslintConfig,
	{
		languageOptions: {
			parserOptions: {
				projectService: { allowDefaultProject: ["rules/*.js"] },
				tsconfigRootDir: import.meta.dirname,
			},
		},
	},
	{
		// Plain JavaScript over untyped ESTree nodes: type-aware "unsafe any"
		// rules would flag every node access, and the rule's own tests cover it.
		files: ["rules/**/*.js"],
		rules: {
			"@typescript-eslint/no-unsafe-assignment": "off",
			"@typescript-eslint/no-unsafe-call": "off",
			"@typescript-eslint/no-unsafe-member-access": "off",
			"@typescript-eslint/no-unsafe-argument": "off",
			"@typescript-eslint/no-unsafe-return": "off",
		},
	}
);
