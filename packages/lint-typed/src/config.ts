/**
 * Loads every package's lint-typed.config.ts and merges them into one scope: the
 * repo-relative files to lint, and the rule groups that apply to them. A
 * package's own groups come after the shared base and test groups, so they
 * override those.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

import { err, ok, type Result, ResultAsync } from "neverthrow";

import { toError } from "./errors.ts";
import { isIgnored } from "./files.ts";
import { BASE_RULES, TEST_FILE_GLOBS, TEST_RULES } from "./presets.ts";
import type { PackageConfig, RuleGroup } from "./types.ts";

/** Where the package configs live: the scripts folder, each app and package. */
/** The name each config file exports its scope under. */
const LINT_SCOPE_EXPORT = "lintScope";
const CONFIG_GLOBS = [
	"scripts/lint-typed.config.ts",
	"apps/*/lint-typed.config.ts",
	"packages/*/lint-typed.config.ts",
];

/** The merged scope of every package: what to lint and the rules that apply. */
export type Scope = {
	files: string[];
	groups: RuleGroup[];
};

/** Each glob with the package directory in front. The repo root is "". */
function underPackage(directory: string, globs: string[]): string[] {
	return globs.map((glob) =>
		directory === "" ? glob : `${directory}/${glob}`
	);
}

/** The rule groups a package contributes: the shared base and test groups for
 *  its files, then its own groups, all with repo-relative globs. */
function groupsOf(directory: string, config: PackageConfig): RuleGroup[] {
	const own = (config.groups ?? []).map((group): RuleGroup => {
		const ignores = group.ignores ?? [];
		return {
			files: underPackage(directory, group.files),
			ignores: underPackage(directory, ignores),
			rules: group.rules,
		};
	});
	return [
		{ files: underPackage(directory, config.files), rules: BASE_RULES },
		{ files: underPackage(directory, TEST_FILE_GLOBS), rules: TEST_RULES },
		...own,
	];
}

/** The repo-relative files one package lints: its globs, minus its ignores and
 *  the global ones. */
async function filesOf(
	root: string,
	directory: string,
	config: PackageConfig
): Promise<string[]> {
	const ignores = underPackage(directory, config.ignores ?? []);
	const found: string[] = [];
	for (const glob of underPackage(directory, config.files)) {
		const scanned = new Bun.Glob(glob).scan({ cwd: root, onlyFiles: true });
		for await (const file of scanned) {
			if (!isIgnored(file, ignores)) found.push(file);
		}
	}
	return found;
}

/** The directory of a repo-relative config path: the package it configures. */
function directoryOf(path: string): string {
	return path.slice(0, path.lastIndexOf("/"));
}

function isPackageConfig(value: unknown): value is PackageConfig {
	if (typeof value !== "object" || value === null) return false;
	const candidate = value as Partial<PackageConfig>;
	return (
		Array.isArray(candidate.files) &&
		(candidate.groups === undefined || Array.isArray(candidate.groups))
	);
}

/** The first required file that is gone, or undefined when all are present. */
export function missingRequiredFile(
	required: string[],
	root: string,
	isPresent: (path: string) => boolean = existsSync
): string | undefined {
	return required.find((file) => !isPresent(join(root, file)));
}

/** The package config at the repo-relative `path`, or why it did not load. */
async function readConfig(
	root: string,
	path: string
): Promise<Result<PackageConfig, Error>> {
	const loaded = await settleImport(join(root, path));
	if (loaded.isErr()) return err(loaded.error);
	const config: unknown = loaded.value[LINT_SCOPE_EXPORT];
	return isPackageConfig(config)
		? ok(config)
		: err(
				new Error(
					`${path} must export ${LINT_SCOPE_EXPORT} = definePackage({...})`
				)
			);
}

async function settleImport(
	path: string
): Promise<Result<Record<string, unknown>, Error>> {
	return ResultAsync.fromPromise(import(path), toError);
}

/** Every package config file under `root`, repo-relative and sorted. */
async function configPaths(root: string): Promise<string[]> {
	const found: string[] = [];
	for (const glob of CONFIG_GLOBS) {
		const scanned = new Bun.Glob(glob).scan({ cwd: root, onlyFiles: true });
		for await (const path of scanned) found.push(path);
	}
	return found.sort((left, right) => left.localeCompare(right));
}

/**
 * The merged scope of every package config under `root`. Fails when a config
 * does not load, or when a file a rule option names is gone.
 */
export async function loadScope(root: string): Promise<Result<Scope, Error>> {
	const scope: Scope = { files: [], groups: [] };
	const required: string[] = [];
	const paths = await configPaths(root);
	for (const path of paths) {
		const read = await readConfig(root, path);
		if (read.isErr()) return err(read.error);
		const directory = directoryOf(path);
		const config = read.value;
		scope.files.push(...(await filesOf(root, directory, config)));
		scope.groups.push(...groupsOf(directory, config));
		required.push(...(config.requiredFiles ?? []));
	}
	const missing = missingRequiredFile(required, root);
	if (missing !== undefined) {
		return err(
			new Error(
				`${missing} is named by a rule option but is gone: update the lint-typed.config.ts that names it`
			)
		);
	}
	scope.files = [...new Set(scope.files)].sort((left, right) =>
		left.localeCompare(right)
	);
	return ok(scope);
}
