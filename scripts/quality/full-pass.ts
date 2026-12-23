/**
 * The full mutation pass: makes every small change fallow can plan, in every
 * package tested by turbo-test, and records which tests notice each one. It
 * takes many hours and is not for CI. A pull request checks its own changes
 * (`check-changes.ts`), so a full pass is rarely needed.
 *
 * It starts 4 workers unless told otherwise, does not start without room in
 * memory, and stops by itself when memory gets low. On a machine that others
 * use, also give it a hard limit, so that it can only end itself:
 *   systemd-run --user --scope -p MemoryMax=10G -p MemorySwapMax=0 \\
 *     nice -n 19 bun scripts/quality/full-pass.ts
 *
 * Usage: bun scripts/quality/full-pass.ts [--workers=<n>] [path...]
 * A path (`apps/web/convex/people.ts`, `apps/web/convex/`) limits the pass.
 * It first runs every test file once to measure which code it reaches, so a
 * change is tried on the tests that run it, whatever they name.
 * It reads the last commit and works in temporary worktrees. Ctrl-C stops it
 * after the changes in progress; the same command on the same commit goes on
 * from there. Results: reports/mutation/<commit>/summary.md and journal.jsonl.
 */
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import path from "node:path";

import { err, ok, type Result } from "neverthrow";

import {
	describeRunnerFetchError,
	ensureTurboTestBinary,
} from "../../packages/config-vite/src/fetch.ts";
import { guarded, withTemporaryDirectory } from "../result.ts";

import { interleaved, type Judgement, judgeInStages } from "./batch.ts";
import {
	addCheckouts,
	availableMemory,
	output,
	ROOT,
	usesOurRunner,
} from "./checkout.ts";
import {
	describeChange,
	type Mutant,
	provenTests,
	verdictOf,
} from "./mutants.ts";
import {
	type PassOptions,
	type Plan,
	planWorkspace,
	relativeName,
	type Task,
} from "./passPlan.ts";
import { type Entry, summaryOf } from "./passReport.ts";

const BYTES_PER_GIGABYTE = 1_000_000_000;
const WORKERS_FLAG = "--workers=";
/** Few on purpose: other work may run on the same machine. */
const DEFAULT_WORKERS = 4;
const MEMORY_PER_WORKER = 1_500_000_000;
/** Below this the pass stops by itself, before the machine starts to swap. */
const MEMORY_TO_KEEP_FREE = 4_000_000_000;
/** Set by Ctrl-C. */
const interruption = { isStopping: false };

/** How many workers to start: an error when there is no room for them. */
function workersOf(flag: string | undefined): Result<number, Error> {
	const workers =
		flag === undefined
			? DEFAULT_WORKERS
			: Number(flag.slice(WORKERS_FLAG.length));
	if (!Number.isInteger(workers) || workers < 1)
		return err(new Error(`${WORKERS_FLAG} needs a number`));
	const needed = workers * MEMORY_PER_WORKER + MEMORY_TO_KEEP_FREE;
	const available = availableMemory();
	return available < needed
		? err(
				new Error(
					`${workers} workers need ${gigabytes(needed)} GB of free memory, and ${gigabytes(available)} GB is free. Use fewer with ${WORKERS_FLAG}`
				)
			)
		: ok(workers);
}

function gigabytes(bytes: number): string {
	return (bytes / BYTES_PER_GIGABYTE).toFixed(1);
}

function workspaces(paths: readonly string[]): string[] {
	return ["apps", "packages"]
		.flatMap((group) =>
			readdirSync(path.join(ROOT, group)).map(
				(name) => `${group}/${name}`
			)
		)
		.filter(
			(workspace) =>
				existsSync(path.join(ROOT, workspace, "package.json")) &&
				usesOurRunner(workspace) &&
				(paths.length === 0 ||
					paths.some((entry) =>
						`${entry}/`.startsWith(`${workspace}/`)
					))
		);
}

function entryFor(
	workspace: string,
	mutant: Mutant,
	result: Pick<Entry, "verdict" | "noticedBy">
): Entry {
	const source = readFileSync(path.join(ROOT, workspace, mutant.file));
	return {
		workspace,
		id: mutant.mutant_id,
		file: mutant.file,
		line: mutant.line,
		change: describeChange(source, mutant),
		...result,
	};
}

function unreached(workspace: string, mutant: Mutant): Entry {
	return entryFor(workspace, mutant, { verdict: "unreached", noticedBy: [] });
}

function entryOf(workspace: string, { mutant, outcome }: Judgement): Entry {
	return entryFor(workspace, mutant, {
		verdict: verdictOf(outcome),
		noticedBy: provenTests(outcome.report).map(
			({ file, test }) =>
				`${relativeName(file, workspace)} > ${test.fullName}`
		),
	});
}

function readJournal(file: string): Entry[] {
	if (!existsSync(file)) return [];
	return readFileSync(file, "utf8")
		.split("\n")
		.filter((line) => line.endsWith("}"))
		.map((line) => JSON.parse(line) as Entry);
}

async function judgeAll(
	checkouts: string[],
	tasks: Task[],
	journal: string
): Promise<void> {
	const waiting = [...tasks];
	const total = tasks.reduce((sum, task) => sum + task.mutants.length, 0);
	let judged = 0;
	async function work(checkout: string) {
		for (
			let task = waiting.shift();
			task !== undefined && !interruption.isStopping;
			task = waiting.shift()
		) {
			if (availableMemory() < MEMORY_TO_KEEP_FREE) {
				interruption.isStopping = true;
				console.log("full pass: memory is low, stopping by itself");
				return;
			}
			const { workspace, stages, mutants, durations } = task;
			// Every test runs to its end, so that each one's catches are known.
			const place = {
				checkout,
				workspace,
				isStoppingEarly: false,
				durations,
			};
			const outcomes =
				stages.length > 0
					? await judgeInStages(place, stages, mutants)
					: [];
			const entries =
				stages.length > 0
					? outcomes.map((outcome) => entryOf(workspace, outcome))
					: mutants.map((mutant) => unreached(workspace, mutant));
			appendFileSync(
				journal,
				entries.map((entry) => `${JSON.stringify(entry)}\n`).join("")
			);
			judged += entries.length;
			console.log(
				`${judged}/${total} ${workspace}/${mutants[0].file}: ${entries.length} changes`
			);
		}
	}
	await Promise.all(checkouts.map((checkout) => work(checkout)));
}

async function pass(
	options: PassOptions,
	directory: string
): Promise<Result<void, Error>> {
	// Every worktree starts with this copy; a slow line would time out in each.
	const runner = await ensureTurboTestBinary(ROOT, {
		fetch: (url) => fetch(url),
		onStatus: (message) => {
			console.log(`full pass: ${message}`);
		},
	});
	if (runner.isErr())
		return err(new Error(describeRunnerFetchError(runner.error)));
	const checkouts = await addCheckouts(directory, options.workers);
	if (checkouts.isErr()) return err(checkouts.error);
	const [first = directory] = checkouts.value;
	const journal = path.join(options.folder, "journal.jsonl");
	const done = new Set(
		readJournal(journal).map((entry) => `${entry.workspace} ${entry.id}`)
	);
	console.log(`full pass: ${done.size} changes already judged`);
	const plans: Plan[] = [];
	for (const workspace of workspaces(options.paths)) {
		const plan = await planWorkspace(
			{ checkout: first, workspace },
			options,
			done
		);
		if (plan.isErr()) return err(plan.error);
		plans.push(plan.value);
	}
	await judgeAll(
		checkouts.value,
		interleaved(plans.map((plan) => plan.tasks)),
		journal
	);
	writeFileSync(
		path.join(options.folder, "summary.md"),
		summaryOf(
			readJournal(journal),
			plans.flatMap((plan) => plan.ownTests)
		)
	);
	console.log(
		`full pass: ${interruption.isStopping ? "stopped; run it again to go on" : "done"}. ${options.folder}/summary.md`
	);
	return ok();
}

async function main(commandArguments: string[]): Promise<Result<void, Error>> {
	const flag = commandArguments.find((entry) =>
		entry.startsWith(WORKERS_FLAG)
	);
	const counted = workersOf(flag);
	if (counted.isErr()) return err(counted.error);
	const workers = counted.value;
	const paths = commandArguments.filter((entry) => entry !== flag);
	if (workspaces(paths).length === 0)
		return err(new Error(`no package to test in ${paths.join(", ")}`));
	const dirty = await output("git", ["status", "--porcelain"], ROOT);
	if (dirty.isErr()) return err(dirty.error);
	if (dirty.value !== "")
		return err(new Error("commit or remove your changes first"));
	const commit = await output(
		"git",
		["rev-parse", "--short=9", "HEAD"],
		ROOT
	);
	if (commit.isErr()) return err(commit.error);
	const folder = path.join(ROOT, "reports/mutation", commit.value.trim());
	mkdirSync(folder, { recursive: true });
	process.once("SIGINT", () => {
		interruption.isStopping = true;
		console.log("full pass: stopping after the changes in progress");
	});
	console.log(`full pass: ${workers} workers`);
	const outcome = await withTemporaryDirectory(
		"jos-full-pass-",
		(directory) =>
			guarded(() => pass({ workers, paths, folder }, directory))
	);
	// The directory is gone; this drops git's record of the worktrees in it.
	const pruned = await output("git", ["worktree", "prune"], ROOT);
	if (outcome.isErr() || pruned.isOk()) return outcome;
	return err(pruned.error);
}

const outcome = await guarded(() => main(process.argv.slice(2)));
if (outcome.isErr()) {
	console.error(`full pass: ${outcome.error.message}`);
	process.exitCode = 1;
}
