/**
 * Loads every package's lint-typed.config.ts for the Rust runner (`tsrs-lint
 * jos`). A config is TypeScript that runs (it imports constants and JSON), so
 * this loader imports each one and hands the runner the scope document: the
 * shared presets and each package's `lintScope` export, in config path order.
 * The runner does everything else: the shape check, the file scan, the
 * ignores, the rule groups and the required files.
 */
import { err, ok, type Result, ResultAsync } from "neverthrow";

import { toError } from "./errors.ts";
import { BASE_RULES, TEST_FILE_GLOBS, TEST_RULES } from "./presets.ts";

/** The name each config file exports its scope under. */
const LINT_SCOPE_EXPORT = "lintScope";
/** Where the package configs live: the scripts folder, each app and package. */
const CONFIG_GLOBS = [
	"scripts/lint-typed.config.ts",
	"apps/*/lint-typed.config.ts",
	"packages/*/lint-typed.config.ts",
];
const DOCUMENT_VERSION = 1;

/** One package's config path (repo-relative) and its `lintScope` export. */
type PackageEntry = { config: string; scope: unknown };

/** What `tsrs-lint jos` reads on stdin. */
type ScopeDocument = {
	version: typeof DOCUMENT_VERSION;
	base_rules: typeof BASE_RULES;
	test_files: string[];
	test_rules: typeof TEST_RULES;
	packages: PackageEntry[];
	oxlint?: string[];
};

/** Every package config file under `root`, repo-relative and sorted. */
async function configPaths(root: string): Promise<string[]> {
	const found: string[] = [];
	for (const glob of CONFIG_GLOBS) {
		const scanned = new Bun.Glob(glob).scan({ cwd: root, onlyFiles: true });
		for await (const path of scanned) found.push(path);
	}
	return found.sort((left, right) => left.localeCompare(right));
}

/** The scope document for every package config under `root`, or why one
 *  did not load. */
export async function scopeDocument(
	root: string
): Promise<Result<ScopeDocument, Error>> {
	const packages: PackageEntry[] = [];
	const configs = await configPaths(root);
	for (const config of configs) {
		const loaded = await ResultAsync.fromPromise(
			import(`${root}/${config}`) as Promise<Record<string, unknown>>,
			toError
		);
		if (loaded.isErr()) return err(loaded.error);
		packages.push({ config, scope: loaded.value[LINT_SCOPE_EXPORT] });
	}
	return ok({
		version: DOCUMENT_VERSION,
		base_rules: BASE_RULES,
		test_files: TEST_FILE_GLOBS,
		test_rules: TEST_RULES,
		packages,
	});
}
