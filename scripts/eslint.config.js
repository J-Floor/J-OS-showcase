import baseConfig, {
	NO_PROMISE_REJECT,
	NO_THROW,
	NO_TRY,
	TEST_FILES,
} from "@j-os/config-eslint";
import tseslint from "typescript-eslint";

// Repo tooling run by Bun (the mirror and quality gates, the leak check, the
// agent guard), typed by scripts/tsconfig.json.
export default tseslint.config(
	...baseConfig,
	{
		languageOptions: {
			parserOptions: {
				projectService: true,
				tsconfigRootDir: import.meta.dirname,
			},
		},
	},
	{
		// Command-line tools with no UI: printing is their output, and case
		// folding is matching logic, never display text. Only the try, throw
		// and reject bans of the shared syntax list apply.
		rules: {
			"no-console": "off",
			"no-restricted-syntax": [
				"error",
				NO_TRY,
				NO_THROW,
				NO_PROMISE_REJECT,
			],
		},
	},
	{
		files: TEST_FILES,
		rules: { "no-restricted-syntax": "off" },
	}
);
