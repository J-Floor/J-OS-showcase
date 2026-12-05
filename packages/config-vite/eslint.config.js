import baseConfig from "@j-os/config-eslint";
import tseslint from "typescript-eslint";

export default tseslint.config(...baseConfig, {
	languageOptions: {
		parserOptions: {
			projectService: { allowDefaultProject: ["index.js"] },
			tsconfigRootDir: import.meta.dirname,
		},
	},
});
