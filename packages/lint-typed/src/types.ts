/** The options a rule takes, as tsrs-lint reads them: an object, or the one
 *  string option return-await takes. */
export type RuleOptions = Record<string, unknown> | string;

/** A rule's setting: its level, or the level with its options. */
export type RuleValue = "error" | "off" | readonly ["error", RuleOptions];

/**
 * Rules that apply to the files its globs match. A later group overrides an
 * earlier one for the same file: "off" removes a rule, and a bare level keeps
 * the options an earlier group set.
 */
export type RuleGroup = {
	files: string[];
	ignores?: string[];
	rules: Record<string, RuleValue>;
};

/**
 * One package's lint scope, written in its own `lint-typed.config.ts`. Globs
 * are relative to the package directory; the runner makes them repo-relative.
 */
export type PackageConfig = {
	/** The files to lint. */
	files: string[];
	/** Files in `files` that no rule applies to. */
	ignores?: string[];
	/**
	 * Repo-relative files that rule options name. A missing one fails the run,
	 * so a moved file cannot silently turn its uses into findings or no findings.
	 */
	requiredFiles?: string[];
	/** The package's own rule groups, after the shared base and test groups. */
	groups?: RuleGroup[];
};
