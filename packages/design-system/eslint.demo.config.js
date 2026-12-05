import { NO_PROMISE_REJECT, NO_THROW, NO_TRY } from "@j-os/config-eslint";
import tseslint from "typescript-eslint";

/** Demos stay outside the full rule set, but never throw or catch. */
export default tseslint.config({
	files: ["src/**/*.demo.tsx"],
	languageOptions: { parser: tseslint.parser },
	// The demos' other disables belong to rules this config does not load.
	linterOptions: { reportUnusedDisableDirectives: "off" },
	rules: {
		"no-restricted-syntax": ["error", NO_TRY, NO_THROW, NO_PROMISE_REJECT],
	},
});
