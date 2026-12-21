/**
 * Deletes one legacy item's code mechanically: its whole files, its marked
 * blocks in every tracked file, its registry entry and its modules in the
 * generated Convex API types; raises MIN_BUILD for a builds item. Then writes the retire plan. Run from a checkout of the repo.
 */
import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { err, ok, type Result } from "neverthrow";

import {
	isMarkerCandidate,
	MARKED_ROOTS,
	removeBlocks,
} from "../../apps/web/convex/legacy/markers.ts";
import {
	LEGACY,
	type LegacyItem,
} from "../../apps/web/convex/legacy/registry.ts";
import {
	laterCutoff,
	UNTRACKED_ONLY,
} from "../../apps/web/convex/lib/builds.ts";
import { SITE_TIMEZONE, todayIn } from "../../apps/web/convex/lib/time.ts";
import { attempt } from "../result.ts";

export type RetireResult = {
	removedFiles: string[];
	editedFiles: string[];
	minBuild: string;
	planPath: string;
};

const REGISTRY_PATH = "apps/web/convex/legacy/registry.ts";
const MIN_BUILD_PATH = "apps/web/convex/legacy/minBuild.ts";
const CONVEX_DIRECTORY = "apps/web/convex/";
const CONVEX_API_PATH = `${CONVEX_DIRECTORY}_generated/api.d.ts`;
const PLANS_DIRECTORY = "docs/superpowers/plans";
const MIN_BUILD_LINE = /export const MIN_BUILD = [^;]+;/;
const MIN_BUILD_VALUE = /export const MIN_BUILD = ([^;]+);/;
const QUOTED = /^"([^"]*)"$/;
const BUILDS_IMPORT = /^import \{ ([^}]*) \} from "\.\.\/lib\/builds\.ts";$/m;

function messageOf(error: Error): string {
	return error.message;
}

function git(root: string, args: string[]): Result<string, string> {
	return attempt(() =>
		// oxlint-disable-next-line no-os-command-from-path -- git is the developer's own tool, as every package script uses
		execFileSync("git", args, { cwd: root, encoding: "utf8" })
	).mapErr(messageOf);
}

function readText(root: string, file: string): Result<string, string> {
	return attempt(() => readFileSync(join(root, file), "utf8")).mapErr(
		messageOf
	);
}

function writeText(
	root: string,
	file: string,
	text: string
): Result<void, string> {
	return attempt(() => {
		writeFileSync(join(root, file), text);
	}).mapErr(messageOf);
}

/** Replaces every block of `name` in every tracked code file that names it
 *  (docs are records and keep their examples). */
function removeMarkedBlocks(
	root: string,
	name: string
): Result<string[], string> {
	const listed = git(root, ["ls-files", ...MARKED_ROOTS]);
	if (listed.isErr()) return err(listed.error);
	const edited: string[] = [];
	const files = listed.value
		.split("\n")
		.filter((file) => isMarkerCandidate(file));
	for (const file of files) {
		const regular = attempt(() => lstatSync(join(root, file)).isFile());
		if (regular.isErr()) return err(regular.error.message);
		if (!regular.value) continue;
		const text = readText(root, file);
		if (text.isErr()) return err(text.error);
		if (!text.value.includes(`legacy:start ${name}`)) continue;
		const result = removeBlocks(text.value, name);
		if (result.isErr())
			return err(`${file}:${result.error.line}: ${result.error.message}`);
		if (result.value === text.value) continue;
		const written = writeText(root, file, result.value);
		if (written.isErr()) return err(written.error);
		edited.push(file);
	}
	return ok(edited);
}

function buildsImport(names: string[]): string {
	return `import { ${names.join(", ")} } from "../lib/builds.ts";`;
}

function importedNames(match: RegExpExecArray): string[] {
	return match[1]
		.split(",")
		.map((name) => name.trim())
		.filter((name) => name !== "");
}

/** Whether `name` is used in code outside the import line (comments do not count). */
function usedInCode(text: string, name: string): boolean {
	const word = new RegExp(`\\b${name}\\b`);
	return text.split("\n").some((line) => {
		const code = line.trimStart();
		if (code.startsWith("//") || code.startsWith("*")) return false;
		return word.test(line);
	});
}

/** Drops names from the builds.ts import that the file no longer uses; drops
 *  the import line when none is left. */
function withoutUnusedBuildImports(text: string): string {
	const match = BUILDS_IMPORT.exec(text);
	if (match === null) return text;
	const names = importedNames(match);
	const rest = text.replace(match[0], "");
	const used = names.filter((name) => usedInCode(rest, name));
	if (used.length === names.length) return text;
	if (used.length === 0) return rest.replace(/^\n+/, "");
	return text.replace(match[0], buildsImport(used));
}

/** Adds `name` to the builds.ts import, adding the import line when missing. */
function withBuildsImport(text: string, name: string): string {
	const match = BUILDS_IMPORT.exec(text);
	if (match === null) return `${buildsImport([name])}\n\n${text}`;
	const names = importedNames(match);
	if (names.includes(name)) return text;
	return text.replace(match[0], buildsImport([...names, name]));
}

/** The registry without the object literal of the entry `name`. */
function removeEntry(text: string, name: string): Result<string, string> {
	const line = `\t\tname: "${name}",`;
	const lines = text.split("\n");
	const at = lines.indexOf(line);
	if (at === -1 || lines.lastIndexOf(line) !== at)
		return err(`${REGISTRY_PATH} needs one entry named ${name}`);
	const start = lines.lastIndexOf("\t{", at);
	const end = lines.indexOf("\t},", at);
	if (start === -1 || end === -1)
		return err(`${REGISTRY_PATH}: no braces around ${name}`);
	lines.splice(start, end - start + 1);
	return ok(lines.join("\n"));
}

function currentMinBuild(text: string): Result<string, string> {
	const match = MIN_BUILD_VALUE.exec(text);
	if (match === null) return err(`${MIN_BUILD_PATH} has no MIN_BUILD`);
	const expression = match[1].trim();
	if (expression === "UNTRACKED_ONLY") return ok(UNTRACKED_ONLY);
	const literal = QUOTED.exec(expression);
	if (literal === null)
		return err(
			`${MIN_BUILD_PATH}: MIN_BUILD must be a string literal or UNTRACKED_ONLY`
		);
	return ok(literal[1]);
}

/** Raises MIN_BUILD to the later of its value and the item's cutoff. */
function raiseMinBuild(
	root: string,
	item: LegacyItem
): Result<{ value: string; isChanged: boolean }, string> {
	const text = readText(root, MIN_BUILD_PATH);
	if (text.isErr()) return err(text.error);
	const current = currentMinBuild(text.value);
	if (current.isErr()) return err(current.error);
	if (item.exit.kind === "date")
		return ok({ value: current.value, isChanged: false });
	const value = laterCutoff(current.value, item.exit.before);
	const expression =
		value === UNTRACKED_ONLY ? "UNTRACKED_ONLY" : `"${value}"`;
	const replaced = text.value.replace(
		MIN_BUILD_LINE,
		`export const MIN_BUILD = ${expression};`
	);
	const named =
		value === UNTRACKED_ONLY
			? withBuildsImport(replaced, "UNTRACKED_ONLY")
			: replaced;
	const updated = withoutUnusedBuildImports(named);
	const isChanged = updated !== text.value;
	if (isChanged) {
		const written = writeText(root, MIN_BUILD_PATH, updated);
		if (written.isErr()) return err(written.error);
	}
	return ok({ value, isChanged });
}

/** The generated Convex API without the import and the entry of each deleted
 *  module. A deleted file it does not list (a test) changes nothing. */
function withoutModules(text: string, files: string[]): string {
	const dropped = new Set<string>();
	for (const file of files) {
		if (!file.startsWith(CONVEX_DIRECTORY)) continue;
		const path = file.slice(CONVEX_DIRECTORY.length).replace(/\.ts$/, "");
		const alias = path.replaceAll(/\W/g, "_");
		dropped.add(`import type * as ${alias} from "../${path}.js";`);
		dropped.add(`${path}: typeof ${alias};`);
		dropped.add(`"${path}": typeof ${alias};`);
	}
	return text
		.split("\n")
		.filter((line) => !dropped.has(line.trim()))
		.join("\n");
}

/** Drops the item's deleted modules from the committed Convex API types, which
 *  no codegen run refreshes here. Returns whether the file changed. */
function removeFromConvexApi(
	root: string,
	files: string[]
): Result<boolean, string> {
	if (!files.some((file) => file.startsWith(CONVEX_DIRECTORY)))
		return ok(false);
	const text = readText(root, CONVEX_API_PATH);
	if (text.isErr()) return err(text.error);
	const updated = withoutModules(text.value, files);
	if (updated === text.value) return ok(false);
	return writeText(root, CONVEX_API_PATH, updated).map(() => true);
}

/** Deletes the item's whole files. Returns whether the generated Convex API
 *  changed with them. */
function removeFiles(root: string, files: string[]): Result<boolean, string> {
	if (files.length === 0) return ok(false);
	const removed = git(root, ["rm", "-q", "--", ...files]);
	if (removed.isErr()) return err(removed.error);
	return removeFromConvexApi(root, files);
}

function exitText(item: LegacyItem): string {
	const exit = item.exit;
	if (exit.kind === "date") return `the day after ${exit.after} has started`;
	if (exit.before === UNTRACKED_ONLY) return "no untracked build is left";
	return `no build older than ${exit.before} is left`;
}

function planText(
	item: LegacyItem,
	minBuild: string,
	edited: string[]
): string {
	const lines = [
		`# Retire legacy item \`${item.name}\``,
		"",
		item.what,
		"",
		`- Exit: ${exitText(item)}. Since ${item.since}.`,
		`- Removed files: ${item.files.length > 0 ? item.files.join(", ") : "none"}.`,
		`- Edited files: ${edited.join(", ")}.`,
		`- MIN_BUILD: ${minBuild}.`,
		"",
	];
	if (item.dataStep !== undefined)
		lines.push("## Before merging", "", item.dataStep, "");
	return lines.join("\n");
}

/** Drops the registry entry of `name` and the builds.ts import it leaves unused. */
function removeRegistryEntry(root: string, name: string): Result<void, string> {
	const registry = readText(root, REGISTRY_PATH);
	if (registry.isErr()) return err(registry.error);
	const withoutEntry = removeEntry(registry.value, name);
	if (withoutEntry.isErr()) return err(withoutEntry.error);
	return writeText(
		root,
		REGISTRY_PATH,
		withoutUnusedBuildImports(withoutEntry.value)
	);
}

/** Writes the retire plan at `planPath`, its folder made when missing. */
function writePlan(planPath: string, text: string): Result<void, string> {
	return attempt(() => {
		mkdirSync(dirname(planPath), { recursive: true });
		writeFileSync(planPath, text);
	}).mapErr(messageOf);
}

/** Deletes the code of the legacy item `name` in the checkout at `root`.
 *  Returns an `Err`, with the file and line, when a marker is malformed or a
 *  step fails; the checkout may be partly changed by then. */
export function retire(
	root: string,
	name: string,
	today: string,
	items: LegacyItem[] = LEGACY
): Result<RetireResult, string> {
	const item = items.find((candidate) => candidate.name === name);
	if (item === undefined) return err(`no legacy item named ${name}`);

	const convexApi = removeFiles(root, item.files);
	if (convexApi.isErr()) return err(convexApi.error);
	const markedFiles = removeMarkedBlocks(root, name);
	if (markedFiles.isErr()) return err(markedFiles.error);
	const registry = removeRegistryEntry(root, name);
	if (registry.isErr()) return err(registry.error);
	const minBuild = raiseMinBuild(root, item);
	if (minBuild.isErr()) return err(minBuild.error);

	const edited = [
		...markedFiles.value,
		REGISTRY_PATH,
		...(minBuild.value.isChanged ? [MIN_BUILD_PATH] : []),
		...(convexApi.value ? [CONVEX_API_PATH] : []),
	];
	const planPath = join(root, PLANS_DIRECTORY, `${today}-retire-${name}.md`);
	const plan = writePlan(
		planPath,
		planText(item, minBuild.value.value, edited)
	);
	if (plan.isErr()) return err(plan.error);
	return ok({
		removedFiles: item.files,
		editedFiles: edited,
		minBuild: minBuild.value.value,
		planPath,
	});
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	if (args.length === 0) {
		console.error("usage: bun scripts/legacy/retire.ts <name>");
		process.exit(2);
	}
	const [name] = args;
	const root = resolve(import.meta.dir, "../..");
	const today = todayIn(SITE_TIMEZONE, Date.now());
	const outcome = retire(root, name, today);
	if (outcome.isErr()) {
		console.error(outcome.error);
		process.exit(1);
	}
	console.log(JSON.stringify(outcome.value, null, 2));
}
