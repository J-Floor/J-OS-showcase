import baseConfig from "@j-os/config-eslint";
import tseslint from "typescript-eslint";

export default tseslint.config(
	{ ignores: ["dist/**"] },
	...baseConfig,
	{
		languageOptions: {
			parserOptions: {
				projectService: true,
				tsconfigRootDir: import.meta.dirname,
			},
		},
	}
);
