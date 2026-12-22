/**
 * The full mutation pass: makes every small change fallow can plan, in every
 * package tested by turbo-test, and records which tests notice each one. It
 * takes hours on many cores and is meant for a strong machine, not for CI.
 *
 * Usage: bun scripts/quality/full-pass.ts [--workers=<n>] [path...]
 * A path (`apps/web/convex/people.ts`, `apps/web/convex/`) limits the pass.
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
import { availableParallelism, totalmem } from "node:os";
import path from "node:path";

import { err, ok, type Result } from "neverthrow";

import { chunked } from "../../apps/web/src/lib/chunks.ts";
import { guarded, withTemporaryDirectory } from "../result.ts";

import { interleaved, type Judgement, judgeInStages } from "./batch.ts";
import {
	addCheckouts,
	output,
	planOf,
	ROOT,
	runTests,
	testSources,
	usesOurRunner,
} from "./checkout.ts";
import { describeChange } from "./codeCheck.ts";
import {
	type Mutant,
	provenTests,
	type TestReport,
	testStages,
	verdictOf,
} from "./mutants.ts";
import { type Entry, type OwnTest, summaryOf } from "./passReport.ts";

const WORKERS_FLAG = "--workers=";
const SPARE_CORES = 2;
const MEMORY_PER_WORKER = 1_500_000_000;
const CHANGES_PER_TASK = 30;
const BASELINE_LIMIT_MILLISECONDS = 3_600_000;
const COPY_MARK = /\.zz[0-9a-f]+(?=\.test\.)/;

type Baseline = {
	durations: Map<string, number>;
	/** The green test files and the full names of their passing tests. */
	tests: Map<string, string[]>;
};

type Task = {
	workspace: string;
	stages: string[][];
	mutants: Mutant[];
	durations: Map<string, number>;
};

type Plan = { tasks: Task[]; ownTests: OwnTest[]; untested: string[] };

type Options = { workers: number; paths: string[]; folder: string };

/** Set by Ctrl-C. */
const interruption = { isStopping: false };

function defaultWorkers(): number {
	return Math.max(
		1,
		Math.min(
			availableParallelism() - SPARE_CORES,
			Math.floor(totalmem() / MEMORY_PER_WORKER)
		)
	);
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

/** A test file's path from its package, whichever checkout and copy it ran in. */
function relativeName(name: string, workspace: string): string {
	const marker = `/${workspace}/`;
	return name
		.slice(name.lastIndexOf(marker) + marker.length)
		.replace(COPY_MARK, "");
}

/** Reads the green files of a run: how long each took, and its tests. */
function baselineOf(report: TestReport, workspace: string): Baseline {
	const green = report.testResults.filter((file) => file.status === "passed");
	return {
		durations: new Map(
			green.map((file) => [
				relativeName(file.name, workspace),
				file.endTime - file.startTime,
			])
		),
		tests: new Map(
			green.map((file) => [
				relativeName(file.name, workspace),
				file.assertionResults
					.filter((test) => test.status === "passed")
					.map((test) => test.fullName),
			])
		),
	};
}

/** Runs all named tests on the unchanged code: a red file cannot judge. */
async function measure(
	checkout: string,
	workspace: string,
	files: string[],
	jobs: number
): Promise<Result<Baseline, Error>> {
	console.log(`${workspace}: running ${files.length} test files unchanged`);
	const { report } = await runTests(checkout, files, {
		workspace,
		isBailing: false,
		limit: BASELINE_LIMIT_MILLISECONDS,
		jobs,
	});
	if (report === undefined)
		return err(
			new Error(`${workspace}: the unchanged tests gave no report`)
		);
	const baseline = baselineOf(report, workspace);
	const red = files.filter((file) => !baseline.tests.has(file));
	for (const file of red)
		console.log(`${workspace}/${file}: red before any change, left out`);
	return baseline.tests.size > 0
		? ok(baseline)
		: err(
				new Error(
					`${workspace}: no test file is green before any change`
				)
			);
}

/** The tasks of one package, without the changes the journal already has. */
async function planWorkspace(
	workspace: string,
	checkout: string,
	options: Options,
	done: ReadonlySet<string>
): Promise<Result<Plan, Error>> {
	const plan = await planOf(workspace, []);
	if (plan.isErr()) return err(plan.error);
	const sources = await testSources(workspace);
	if (sources.isErr()) return err(sources.error);
	const byModule = [
		...Map.groupBy(plan.value, (mutant) => mutant.file),
	].filter(
		([module]) =>
			options.paths.length === 0 ||
			options.paths.some((entry) =>
				`${workspace}/${module}`.startsWith(entry)
			)
	);
	const stagesOf = new Map(
		byModule.map(([module]) => [module, testStages(module, sources.value)])
	);
	const files = [...new Set([...stagesOf.values()].flat(2))];
	const untested = byModule
		.filter(([module]) => stagesOf.get(module)?.length === 0)
		.map(([module]) => `${workspace}/${module}`);
	if (files.length === 0) return ok({ tasks: [], ownTests: [], untested });
	const baseline = await measure(checkout, workspace, files, options.workers);
	if (baseline.isErr()) return err(baseline.error);
	const { durations, tests } = baseline.value;
	const ownTests: OwnTest[] = [];
	const perModule = byModule.map(([module, mutants]) => {
		const stages = (stagesOf.get(module) ?? [])
			.map((stage) => stage.filter((file) => tests.has(file)))
			.filter((stage) => stage.length > 0);
		if (stages.length === 0) return [];
		ownTests.push(
			...stages[0].flatMap((file) =>
				(tests.get(file) ?? []).map((name) => ({
					name: `${file} > ${name}`,
					workspace,
					module,
				}))
			)
		);
		const open = mutants.filter(
			(mutant) => !done.has(`${workspace} ${mutant.mutant_id}`)
		);
		return chunked(open, CHANGES_PER_TASK).map((batch) => ({
			workspace,
			stages,
			mutants: batch,
			durations,
		}));
	});
	return ok({ tasks: interleaved(perModule), ownTests, untested });
}

function entryOf(workspace: string, { mutant, outcome }: Judgement): Entry {
	const source = readFileSync(path.join(ROOT, workspace, mutant.file));
	return {
		workspace,
		id: mutant.mutant_id,
		file: mutant.file,
		line: mutant.line,
		change: describeChange(source, mutant),
		verdict: verdictOf(outcome),
		noticedBy: provenTests(outcome.report).map(
			({ file, test }) =>
				`${relativeName(file, workspace)} > ${test.fullName}`
		),
	};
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
			const { workspace, stages, mutants, durations } = task;
			// Every test runs to its end, so that each one's catches are known.
			const place = {
				checkout,
				workspace,
				isStoppingEarly: false,
				durations,
			};
			const outcomes = await judgeInStages(place, stages, mutants);
			appendFileSync(
				journal,
				outcomes
					.map(
						(outcome) =>
							`${JSON.stringify(entryOf(workspace, outcome))}\n`
					)
					.join("")
			);
			judged += outcomes.length;
			console.log(
				`${judged}/${total} ${workspace}/${mutants[0].file}: ${outcomes.length} changes`
			);
		}
	}
	await Promise.all(checkouts.map((checkout) => work(checkout)));
}

async function pass(
	options: Options,
	directory: string
): Promise<Result<void, Error>> {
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
		const plan = await planWorkspace(workspace, first, options, done);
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
			plans.flatMap((plan) => plan.ownTests),
			plans.flatMap((plan) => plan.untested)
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
	const workers =
		flag === undefined
			? defaultWorkers()
			: Number(flag.slice(WORKERS_FLAG.length));
	if (!Number.isInteger(workers) || workers < 1)
		return err(new Error(`${WORKERS_FLAG} needs a number`));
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
