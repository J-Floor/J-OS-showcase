/**
 * Checks that each test a branch adds or changes can notice a change in our
 * code: it must fail on at least one small change to a module it names, while
 * another test of its file still passes. A test of the browser or of a
 * library fails on none.
 *
 * Usage: bun scripts/quality/changed-tests.ts [--base=<ref>] [--strict]
 * It reads the last commit. It reports, as GitHub warnings in CI, and fails
 * only with --strict. A test that cannot pass this check (it reads a
 * stylesheet, it checks types) says so above it: `// no-mutant: <reason>`.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { err, ok, type Result } from "neverthrow";

import { chunked } from "../../apps/web/src/lib/chunks.ts";
import { guarded, withTemporaryDirectory } from "../result.ts";

import { interleaved, judgeBatch } from "./batch.ts";
import {
	changedBlocks,
	changedLines,
	isTitled,
	namedModules,
	provenTitles,
	ranked,
	type TestBlock,
} from "./changedTests.ts";
import { addCheckouts, output, planOf, ROOT, runTests } from "./checkout.ts";
import { type Mutant, verdictOf } from "./mutants.ts";

const BASE_FLAG = "--base=";
const STRICT_FLAG = "--strict";
const DEFAULT_BASE = "origin/main";
const TEST_PATH = /^((?:apps|packages)\/[^/]+)\/(.+\.test\.tsx?)$/;
const WORKERS = 2;
/** A count, not a time, so that a slow machine tries the same changes. */
const CHANGES_PER_FILE = 60;
const CHANGES_PER_BATCH = 20;
const BUDGET_MILLISECONDS = 600_000;

type ChangedFile = {
	workspace: string;
	/** From the workspace package. */
	file: string;
	blocks: TestBlock[];
	mutants: Mutant[];
};

type Finding = { file: string; line: number; message: string };

/** Whether the package runs its tests with the runner this check drives. */
function usesOurRunner(workspace: string): boolean {
	const manifest = JSON.parse(
		readFileSync(path.join(ROOT, workspace, "package.json"), "utf8")
	) as { jos?: { tests?: { runner?: string } } };
	return manifest.jos?.tests?.runner === "turbo-test";
}

/** The changes to try for one test file, the likeliest first. */
async function mutantsFor(
	workspace: string,
	file: string,
	blocks: TestBlock[],
	touched: Map<string, Set<number>>
): Promise<Result<Mutant[], Error>> {
	const directory = path.join(ROOT, workspace);
	const source = readFileSync(path.join(directory, file), "utf8");
	const modules = namedModules(file, source, (candidate) =>
		existsSync(path.join(directory, candidate))
	);
	if (modules.length === 0) return ok([]);
	const plan = await planOf(workspace, modules);
	if (plan.isErr()) return err(plan.error);
	const tests = blocks.map((block) => block.source).join("\n");
	const perModule = modules.map((module) =>
		ranked(
			plan.value.filter((mutant) => mutant.file === module),
			readFileSync(path.join(directory, module), "utf8"),
			touched.get(`${workspace}/${module}`) ?? new Set(),
			tests
		)
	);
	return ok(interleaved(perModule).slice(0, CHANGES_PER_FILE));
}

async function changedFiles(
	base: string
): Promise<Result<ChangedFile[], Error>> {
	const diff = await output(
		"git",
		[
			"diff",
			"--unified=0",
			"--no-color",
			"--no-ext-diff",
			`${base}...HEAD`,
		],
		ROOT
	);
	if (diff.isErr()) return err(diff.error);
	const touched = changedLines(diff.value);
	const files: ChangedFile[] = [];
	for (const [name, lines] of touched) {
		const match = TEST_PATH.exec(name);
		if (match === null || !usesOurRunner(match[1])) continue;
		const [, workspace, file] = match;
		const blocks = changedBlocks(
			readFileSync(path.join(ROOT, name), "utf8"),
			lines
		).filter((block) => !block.isExempt);
		if (blocks.length === 0) continue;
		const mutants = await mutantsFor(workspace, file, blocks, touched);
		if (mutants.isErr()) return err(mutants.error);
		files.push({ workspace, file, blocks, mutants: mutants.value });
	}
	return ok(files);
}

/** Tries changes on one file's modules until each of its tests is proven. */
async function check(
	checkout: string,
	changed: ChangedFile,
	deadline: number
): Promise<Finding[]> {
	const { workspace, file, mutants } = changed;
	const options = { workspace, isBailing: false };
	const name = `${workspace}/${file}`;
	const baseline = await runTests(checkout, [file], options);
	if (verdictOf(baseline) !== "survived")
		return [
			{
				file: name,
				line: 1,
				message: "The file is red before any change.",
			},
		];

	let unproven = changed.blocks;
	let tried = 0;
	const place = { checkout, workspace, isStoppingEarly: false };
	const modules = [...Map.groupBy(mutants, (mutant) => mutant.file).values()];
	const batches = interleaved(
		modules.map((ofModule) => chunked(ofModule, CHANGES_PER_BATCH))
	);
	for (const batch of batches) {
		if (unproven.length === 0 || Date.now() > deadline) break;
		const outcomes = await judgeBatch(place, [file], batch);
		tried += batch.length;
		const titles = outcomes.flatMap(({ outcome }) =>
			provenTitles(outcome.report)
		);
		unproven = unproven.filter(
			(block) => !titles.some((title) => isTitled(block, title))
		);
	}
	console.log(
		`${name}: ${changed.blocks.length - unproven.length} of ${changed.blocks.length} changed tests proven, ${tried} changes tried`
	);
	return unproven.map((block) => ({
		file: name,
		line: block.firstLine,
		message:
			mutants.length === 0
				? `"${block.title}" names none of our modules.`
				: `"${block.title}" noticed none of ${tried} changes to the code it names.`,
	}));
}

async function checkAll(
	files: ChangedFile[],
	directory: string
): Promise<Result<Finding[], Error>> {
	const checkouts = await addCheckouts(
		directory,
		Math.min(WORKERS, files.length)
	);
	if (checkouts.isErr()) return err(checkouts.error);
	const deadline = Date.now() + BUDGET_MILLISECONDS;
	const waiting = [...files];
	const findings: Finding[] = [];
	await Promise.all(
		checkouts.value.map(async (checkout) => {
			for (
				let next = waiting.shift();
				next !== undefined;
				next = waiting.shift()
			) {
				if (Date.now() > deadline) {
					console.log(
						`${next.workspace}/${next.file}: not checked, out of time`
					);
					continue;
				}
				findings.push(...(await check(checkout, next, deadline)));
			}
		})
	);
	return ok(findings);
}

function print(finding: Finding): void {
	const { file, line, message } = finding;
	console.log(
		process.env.GITHUB_ACTIONS === "true"
			? `::warning file=${file},line=${line}::${message}`
			: `${file}:${line} ${message}`
	);
}

async function main(commandArguments: string[]): Promise<Result<void, Error>> {
	const base =
		commandArguments
			.find((entry) => entry.startsWith(BASE_FLAG))
			?.slice(BASE_FLAG.length) ?? DEFAULT_BASE;
	const files = await changedFiles(base);
	if (files.isErr()) return err(files.error);
	if (files.value.length === 0) {
		console.log("changed tests: none to check");
		return ok();
	}
	const findings = await withTemporaryDirectory(
		"jos-changed-tests-",
		(directory) => guarded(() => checkAll(files.value, directory))
	);
	// The directory is gone; this drops git's record of the worktrees in it.
	const pruned = await output("git", ["worktree", "prune"], ROOT);
	if (findings.isErr()) return err(findings.error);
	if (pruned.isErr()) return err(pruned.error);
	for (const finding of findings.value) print(finding);
	return findings.value.length > 0 && commandArguments.includes(STRICT_FLAG)
		? err(new Error(`${findings.value.length} tests to look at`))
		: ok();
}

const outcome = await guarded(() => main(process.argv.slice(2)));
if (outcome.isErr()) {
	console.error(`changed tests: ${outcome.error.message}`);
	process.exitCode = 1;
}
