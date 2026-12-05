import baseConfig from "@j-os/config-eslint";
import { chrome76Config } from "@j-os/config-eslint/chrome76.js";
import tseslint from "typescript-eslint";

/**
 * The TV runs Chrome 76: the build lowers syntax but not DOM or runtime APIs.
 * The shared compat rules live in @j-os/config-eslint/chrome76.js.
 */

export default tseslint.config(
	{ ignores: ["dist/**", "vite.config.ts"] },
	...baseConfig,
	{
		languageOptions: {
			parserOptions: {
				projectService: true,
				tsconfigRootDir: import.meta.dirname,
			},
		},
	},
	...chrome76Config
);
