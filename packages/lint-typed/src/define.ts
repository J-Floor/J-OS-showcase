/**
 * What a package's lint-typed.config.ts imports. It holds no Bun or Node code,
 * so a config file typechecks under any package's tsconfig.
 */
import type { PackageConfig } from "./types.ts";

export {
	chrome76Rules,
	levels,
	SOLID_RULES,
	TEST_FILE_GLOBS,
} from "./presets.ts";
export type {
	PackageConfig,
	RuleGroup,
	RuleOptions,
	RuleValue,
} from "./types.ts";

/** Declares a package's lint scope. The identity function, for the type. */
export function definePackage(config: PackageConfig): PackageConfig {
	return config;
}
