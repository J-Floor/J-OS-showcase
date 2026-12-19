import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { ROOT } from "./constants.ts";
import { oxlintCommand } from "./oxlint.ts";
import { resolveBinary } from "./run.ts";
import { scopeDocument } from "./scope.ts";

const INACTIVE_LEVELS = new Set(["off", "allow"]);
const LINT_SCRIPT = /^lint(:|$)/u;

type RuleListing = { scope: string; value: string; type_aware: boolean };

/** oxlint's stdout, read whole: written to a file, as the JS launcher run by
 *  bun is cut off at 64 KiB when its stdout is a pipe. */
async function run(args: string[], cwd: string): Promise<string> {
	const directory = mkdtempSync(join(tmpdir(), "oxlint-ownership-"));
	const stdout = join(directory, "stdout");
	const child = Bun.spawn([...oxlintCommand()._unsafeUnwrap(), ...args], {
		cwd,
		stdout: Bun.file(stdout),
		stderr: "inherit",
	});
	await child.exited;
	const printed = readFileSync(stdout, "utf8");
	rmSync(directory, { recursive: true, force: true });
	return printed;
}

/** The rule names lint:typed runs, as `tsrs-lint jos resolve` lists them. */
async function typedRuleNames(): Promise<ReadonlySet<string>> {
	const resolved = await resolveBinary(
		ROOT,
		"tsrs-lint",
		process.env,
		console.warn
	);
	const binary = resolved._unsafeUnwrap();
	const loaded = await scopeDocument(ROOT);
	const document = loaded._unsafeUnwrap();
	const child = Bun.spawnSync([binary, "jos", "resolve", "--root", ROOT], {
		stdin: new TextEncoder().encode(JSON.stringify(document)),
		stderr: "inherit",
	});
	return new Set(
		(JSON.parse(child.stdout.toString()) as { typed: string[] }).typed
	);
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
		const typed = await typedRuleNames();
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
