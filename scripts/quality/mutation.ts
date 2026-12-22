/**
 * Mutation report: changes a few modules in small ways and runs the tests that
 * name them on each change. `fallow` plans the changes; turbo-test runs the
 * tests, because only it has the Convex engine that the backend tests need.
 *
 * Usage: bun scripts/quality/mutation.ts [--minutes=<n>] [module...]
 * Without modules it takes this week's group. Modules are relative to apps/web.
 * It mutates the last commit in temporary worktrees, never this checkout.
 *
 * Survivors are reported and do not fail the run. A run that cannot judge
 * does: tests that are red before any change, or a module without tests or
 * changes.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { err, ok, type Result } from "neverthrow";

import { chunked } from "../../apps/web/src/lib/chunks.ts";
import { guarded, withTemporaryDirectory } from "../result.ts";

import { batchSize, interleaved, type Judgement, judgeBatch } from "./batch.ts";
import { addCheckouts, output, planOf, ROOT, runTests } from "./checkout.ts";
import {
	firstFailure,
	groupOfWeek,
	type Mutant,
	testStages,
	type Verdict,
	verdictOf,
} from "./mutants.ts";

const WEB = "apps/web";
const REPORT = path.join(ROOT, WEB, "reports/mutation/report.json");
const WORKERS = 2;
const DEFAULT_MINUTES = 45;
const MILLISECONDS_PER_MINUTE = 60_000;
/** The baseline runs every test of the group at once. */
const BASELINE_LIMIT_MILLISECONDS = 900_000;
const MINUTES_FLAG = "--minutes=";
const TEST_FILES = ["*.test.ts", "*.test.tsx"];

type Judged = {
	id: string;
	file: string;
	line: number;
	operator: string;
	from: string;
	to: string;
	verdict: Verdict;
	killedBy: string | undefined;
};

/** Changes to one module, on their way through its test stages. */
type Task = { mutants: Mutant[]; stages: string[][] };

function judgedAs({ mutant, outcome }: Judgement): Judged {
	return {
		id: mutant.mutant_id,
		file: mutant.file,
		line: mutant.line,
		operator: mutant.operator,
		from: mutant.change.from,
		to: mutant.change.to,
		verdict: verdictOf(outcome),
		killedBy: firstFailure(outcome.report),
	};
}

/** The changes in batches, one of each module in turn, so that a run cut by
 *  its time budget has tried some of every module. */
function tasksOf(
	mutants: readonly Mutant[],
	stages: ReadonlyMap<string, string[][]>
): Task[] {
	const perModule = [...stages].map(([module, moduleStages]) =>
		chunked(
			mutants.filter((mutant) => mutant.file === module),
			batchSize(moduleStages[0]?.length ?? 1)
		).map((batch) => ({ mutants: batch, stages: moduleStages }))
	);
	return interleaved(perModule);
}

/** The test stages of each module, or an error naming the modules without any. */
async function stagesOf(
	modules: string[]
): Promise<Result<Map<string, string[][]>, Error>> {
	const web = path.join(ROOT, WEB);
	const listed = await output("git", ["ls-files", ...TEST_FILES], web);
	if (listed.isErr()) return err(listed.error);
	const tests = listed.value
		.split("\n")
		.filter((file) => file !== "")
		.map((file) => ({
			file,
			source: readFileSync(path.join(web, file), "utf8"),
		}));
	const stages = new Map(
		modules.map((module) => [module, testStages(module, tests)])
	);
	const untested = modules.filter(
		(module) => stages.get(module)?.length === 0
	);
	return untested.length === 0
		? ok(stages)
		: err(new Error(`no test names ${untested.join(", ")}`));
}

/** The tests must pass on the unchanged code: a red one would count as a kill. */
async function checkBaseline(
	checkout: string,
	files: string[]
): Promise<Result<void, Error>> {
	const outcome = await runTests(checkout, files, {
		workspace: WEB,
		isBailing: true,
		limit: BASELINE_LIMIT_MILLISECONDS,
	});
	if (verdictOf(outcome) === "survived") return ok();
	return err(
		new Error(
			`the tests are red before any change: ${firstFailure(outcome.report) ?? "the runner reported no failed test"}`
		)
	);
}

async function judgeAll(
	checkouts: string[],
	tasks: Task[],
	deadline: number
): Promise<Judged[]> {
	const waiting = [...tasks];
	const judged: Judged[] = [];
	async function work(checkout: string) {
		const place = { checkout, workspace: WEB, isStoppingEarly: true };
		for (
			let task = waiting.shift();
			task !== undefined && Date.now() < deadline;
			task = waiting.shift()
		) {
			const [stage = [], ...later] = task.stages;
			const outcomes = await judgeBatch(place, stage, task.mutants);
			// Without a later stage, what survived has its final verdict.
			function isOpen(entry: Judgement): boolean {
				return (
					later.length > 0 && verdictOf(entry.outcome) === "survived"
				);
			}
			const open = outcomes.filter((entry) => isOpen(entry));
			judged.push(
				...outcomes
					.filter((entry) => !isOpen(entry))
					.map((entry) => judgedAs(entry))
			);
			waiting.unshift(
				...chunked(
					open.map(({ mutant }) => mutant),
					batchSize(later[0]?.length ?? 1)
				).map((mutants) => ({ mutants, stages: later }))
			);
		}
	}
	await Promise.all(checkouts.map((checkout) => work(checkout)));
	return judged;
}

function count(judged: Judged[], verdict: Verdict): number {
	return judged.filter((entry) => entry.verdict === verdict).length;
}

function writeReport(judged: Judged[], planned: number): void {
	mkdirSync(path.dirname(REPORT), { recursive: true });
	writeFileSync(
		REPORT,
		`${JSON.stringify({ planned, judged }, undefined, "\t")}\n`
	);
	for (const entry of judged) {
		if (entry.verdict === "killed") continue;
		console.log(
			`${entry.file}:${entry.line} ${entry.verdict} ${entry.operator}: ${JSON.stringify(entry.from)} -> ${JSON.stringify(entry.to)}`
		);
	}
	console.log(
		`mutation: ${judged.length} of ${planned} planned changes run, ${count(judged, "killed")} killed, ${count(judged, "survived")} survived, ${count(judged, "timeout")} timed out, ${count(judged, "error")} did not load`
	);
}

async function mutate(
	modules: string[],
	minutes: number,
	directory: string
): Promise<Result<void, Error>> {
	console.log(`mutation: ${modules.join(", ")}`);
	const plan = await planOf(WEB, modules);
	if (plan.isErr()) return err(plan.error);
	const unplanned = modules.filter(
		(module) => !plan.value.some((mutant) => mutant.file === module)
	);
	if (unplanned.length > 0)
		return err(new Error(`nothing to change in ${unplanned.join(", ")}`));
	const stages = await stagesOf(modules);
	if (stages.isErr()) return err(stages.error);

	const checkouts = await addCheckouts(directory, WORKERS);
	if (checkouts.isErr()) return err(checkouts.error);
	const [first = directory] = checkouts.value;
	const baseline = await checkBaseline(first, [
		...new Set([...stages.value.values()].flat(2)),
	]);
	if (baseline.isErr()) return baseline;

	const judged = await judgeAll(
		checkouts.value,
		tasksOf(plan.value, stages.value),
		Date.now() + minutes * MILLISECONDS_PER_MINUTE
	);
	writeReport(judged, plan.value.length);
	return ok();
}

async function main(commandArguments: string[]): Promise<Result<void, Error>> {
	const flag = commandArguments.find((entry) =>
		entry.startsWith(MINUTES_FLAG)
	);
	const minutes =
		flag === undefined
			? DEFAULT_MINUTES
			: Number(flag.slice(MINUTES_FLAG.length));
	if (Number.isNaN(minutes) || minutes <= 0)
		return err(new Error(`${MINUTES_FLAG} needs a number`));
	const named = commandArguments.filter((entry) => entry !== flag);
	const modules = named.length > 0 ? named : [...groupOfWeek(Date.now())];
	const outcome = await withTemporaryDirectory("jos-mutation-", (directory) =>
		guarded(() => mutate(modules, minutes, directory))
	);
	// The directory is gone; this drops git's record of the worktrees in it.
	const pruned = await output("git", ["worktree", "prune"], ROOT);
	if (outcome.isErr() || pruned.isOk()) return outcome;
	return err(pruned.error);
}

const outcome = await guarded(() => main(process.argv.slice(2)));
if (outcome.isErr()) {
	console.error(`mutation: ${outcome.error.message}`);
	process.exitCode = 1;
}
