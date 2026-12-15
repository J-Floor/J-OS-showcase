import { describe, expect, test } from "bun:test";
import { dirname, resolve } from "node:path";

import { loadScope } from "./config.ts";
import { ROOT } from "./constants.ts";
import { typedRuleNames } from "./ownership.ts";
import { runOxlint } from "./oxlint.ts";

const INACTIVE_LEVELS = new Set(["off", "allow"]);
const LINT_SCRIPT = /^lint(:|$)/u;

type RuleListing = { scope: string; value: string; type_aware: boolean };

/** oxlint's stdout, read whole (see runOxlint). */
async function run(args: string[], cwd: string): Promise<string> {
	const printed = await runOxlint(args, cwd);
	if (printed.isErr()) throw printed.error;
	return printed.value.stdout;
}

/** Repo-relative directory of a repo-relative manifest ("" is the root). */
function directoryOfManifest(manifest: string): string {
	const directory = dirname(manifest);
	return directory === "." ? "" : directory;
}

function hasLintScript(scripts: Record<string, string> | undefined): boolean {
	return Object.keys(scripts ?? {}).some((name) => LINT_SCRIPT.test(name));
}

/** Repo-relative package directories with a lint script ("" is the root). */
async function packagesWithLint(): Promise<string[]> {
	const manifests = ["package.json"];
	const scanned = new Bun.Glob("{apps,packages,legacy}/*/package.json").scan({
		cwd: ROOT,
	});
	for await (const file of scanned) manifests.push(file);
	const directories: string[] = [];
	for (const manifest of manifests) {
		const package_ = (await Bun.file(resolve(ROOT, manifest)).json()) as {
			scripts?: Record<string, string>;
		};
		if (hasLintScript(package_.scripts)) {
			directories.push(directoryOfManifest(manifest));
		}
	}
	return directories;
}

/** Repo-relative directories holding a tracked oxlint config. */
async function configDirectories(): Promise<string[]> {
	const child = Bun.spawn(["git", "ls-files", "--", "*.oxlintrc.json"], {
		cwd: ROOT,
		stdout: "pipe",
	});
	const listed = await new Response(child.stdout).text();
	await child.exited;
	return listed
		.split("\n")
		.filter((file) => file.length > 0)
		.map((file) => directoryOfManifest(file));
}

function isUnder(candidate: string, directory: string): boolean {
	return (
		directory === "" ||
		candidate === directory ||
		candidate.startsWith(`${directory}/`)
	);
}

/** The directories whose oxlint config a package's lint run can use: the
 *  nested configs under it (the root's scripts/ config, say), or the package
 *  itself when it has no nested config. */
function configsFor(directory: string, configs: string[]): string[] {
	const nested = configs.filter((config) => isUnder(config, directory));
	return nested.length > 0 ? nested : [directory];
}

/** Each rule oxlint knows, keyed as --print-config names it: bare for eslint. */
async function typeAwareByKey(): Promise<Map<string, boolean>> {
	const listing = JSON.parse(
		await run(["--rules", "-f", "json"], ROOT)
	) as RuleListing[];
	return new Map(
		listing.map((entry) => [
			entry.scope === "eslint"
				? entry.value
				: `${entry.scope}/${entry.value}`,
			entry.type_aware,
		])
	);
}

/** The rule keys a printed config turns on. */
function activeKeys(rules: Record<string, unknown>): string[] {
	return Object.entries(rules)
		.filter(([, value]) => {
			const level: unknown = Array.isArray(value) ? value[0] : value;
			return !INACTIVE_LEVELS.has(String(level));
		})
		.map(([key]) => key);
}

/** A printed config: its top-level rules and each override's rules. */
type PrintedConfig = {
	rules?: Record<string, unknown>;
	overrides?: { rules?: Record<string, unknown> }[];
};

/** The active rule keys in a printed config, top-level and in its overrides. */
function activeKeysOf(printed: PrintedConfig): string[] {
	const overridden = (printed.overrides ?? []).flatMap((override) =>
		activeKeys(override.rules ?? {})
	);
	return [...activeKeys(printed.rules ?? {}), ...overridden];
}

/** The "config: rule" pairs where an active non-type-aware rule shares a bare
 *  name with a typed rule. */
async function collisionsIn(
	config: string,
	typed: ReadonlySet<string>,
	typeAware: Map<string, boolean>
): Promise<string[]> {
	const printed = JSON.parse(
		await run(["--print-config"], resolve(ROOT, config))
	) as PrintedConfig;
	return activeKeysOf(printed)
		.filter((key) => typeAware.get(key) !== true)
		.filter((key) => typed.has(key.slice(key.lastIndexOf("/") + 1)))
		.map((key) => `${config || "."}: ${key}`);
}

describe("oxlint rules a package runs", () => {
	test("none shares a bare name with a typed rule", async () => {
		const scope = await loadScope(ROOT);
		if (scope.isErr()) throw scope.error;
		const typed = typedRuleNames(scope.value.groups);
		const typeAware = await typeAwareByKey();
		const configs = await configDirectories();
		const packageDirectories = await packagesWithLint();
		const linted = new Set(
			packageDirectories.flatMap((directory) =>
				configsFor(directory, configs)
			)
		);
		const collisions: string[] = [];
		for (const config of linted) {
			collisions.push(...(await collisionsIn(config, typed, typeAware)));
		}
		expect(collisions).toEqual([]);
	});
});
