/**
 * Checks what a branch changes with small changes of its own: each new or
 * edited test must notice one, and each touched line of code must have a test
 * that notices one.
 *
 * Usage: bun scripts/quality/check-changes.ts [--base=<ref>] [--strict]
 * It reads the last commit. It reports, as GitHub warnings in CI, and fails
 * only with --strict. A test or a line that cannot pass says so on the line
 * above it: `// no-mutant: <reason>`.
 */
import { err, ok, type Result } from "neverthrow";

import { guarded, withTemporaryDirectory } from "../result.ts";

import { changedLines } from "./changedTests.ts";
import { addCheckouts, output, ROOT } from "./checkout.ts";
import { changedCodeFiles, checkCode } from "./codeCheck.ts";
import { changedTestFiles, checkTests, type Finding } from "./testCheck.ts";

const BASE_FLAG = "--base=";
const STRICT_FLAG = "--strict";
const DEFAULT_BASE = "origin/main";
const WORKERS = 2;
const BUDGET_MILLISECONDS = 600_000;

type Task = {
	name: string;
	run: (checkout: string, deadline: number) => Promise<Finding[]>;
};

/** One task per touched file, the tests first. */
async function tasksSince(base: string): Promise<Result<Task[], Error>> {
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
	const tests = await changedTestFiles(touched);
	if (tests.isErr()) return err(tests.error);
	const code = await changedCodeFiles(touched);
	if (code.isErr()) return err(code.error);
	return ok([
		...tests.value.map((changed) => ({
			name: `${changed.workspace}/${changed.file}`,
			run: (checkout: string, deadline: number) =>
				checkTests(checkout, changed, deadline),
		})),
		...code.value.map((changed) => ({
			name: `${changed.workspace}/${changed.file}`,
			run: (checkout: string) =>
				checkCode(
					{
						checkout,
						workspace: changed.workspace,
						isStoppingEarly: true,
					},
					changed
				),
		})),
	]);
}

async function runAll(
	tasks: Task[],
	directory: string
): Promise<Result<Finding[], Error>> {
	const checkouts = await addCheckouts(
		directory,
		Math.min(WORKERS, tasks.length)
	);
	if (checkouts.isErr()) return err(checkouts.error);
	const deadline = Date.now() + BUDGET_MILLISECONDS;
	const waiting = [...tasks];
	const findings: Finding[] = [];
	async function work(checkout: string) {
		for (
			let task = waiting.shift();
			task !== undefined;
			task = waiting.shift()
		) {
			if (Date.now() > deadline)
				console.log(`${task.name}: not checked, out of time`);
			else findings.push(...(await task.run(checkout, deadline)));
		}
	}
	await Promise.all(checkouts.value.map((checkout) => work(checkout)));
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
	const tasks = await tasksSince(base);
	if (tasks.isErr()) return err(tasks.error);
	if (tasks.value.length === 0) {
		console.log("changes: nothing to check");
		return ok();
	}
	const findings = await withTemporaryDirectory("jos-changes-", (directory) =>
		guarded(() => runAll(tasks.value, directory))
	);
	// The directory is gone; this drops git's record of the worktrees in it.
	const pruned = await output("git", ["worktree", "prune"], ROOT);
	if (findings.isErr()) return err(findings.error);
	if (pruned.isErr()) return err(pruned.error);
	for (const finding of findings.value) print(finding);
	return findings.value.length > 0 && commandArguments.includes(STRICT_FLAG)
		? err(new Error(`${findings.value.length} places to look at`))
		: ok();
}

const outcome = await guarded(() => main(process.argv.slice(2)));
if (outcome.isErr()) {
	console.error(`changes: ${outcome.error.message}`);
	process.exitCode = 1;
}
