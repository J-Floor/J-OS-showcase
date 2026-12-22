/**
 * The run step of `check:affected`: which candidate test files to run, what to
 * record after a run, how read-only steps run at the same time, and the closing
 * summary. The decisions are pure. The process spawn is passed in, so a test can
 * drive the orchestration without starting anything. Reading a run's output is
 * in runUnit.ts.
 */
import type { PassRecord, PassRun } from "./passed.ts";
import { RUNNER_OUTCOME_OK } from "./runUnit.ts";

const KIB = 1024;
const MILLISECONDS_PER_SECOND = 1000;
const ARGUMENT_BUDGET_KIB = 64;
/** Longest list of file arguments in one run. Longer lists are split over several runs. */
const ARGUMENT_BUDGET = ARGUMENT_BUDGET_KIB * KIB;
/** The passes of a run are recorded when it ends, so a run that is stopped loses at most this many files. */
const FILES_PER_RUN = 150;

export type CommandSpec = {
	name: string;
	command: string;
	args: string[];
	cwd: string;
	env?: NodeJS.ProcessEnv;
	/** Read the output, so it can be printed whole later. Otherwise it goes to the terminal. */
	capture: boolean;
	/** Give way to the planning and the tests: they are the longest chain of a run. */
	isBackground?: boolean;
};

export type CommandOutcome = {
	status: number | null;
	signal: string | null;
	error: string | undefined;
	output: string;
	milliseconds: number;
};

type Spawn = (spec: CommandSpec) => Promise<CommandOutcome>;

type RecordPort = Pick<PassRecord, "hasPassed" | "snapshot" | "record">;

export type PreparedRun = {
	spec: CommandSpec;
	/** The passes of this run, read after it ended. Empty when nothing can be trusted. */
	passesOf(outcome: CommandOutcome): PassRun[];
	/**
	 * How many of the started test files the runner left out, for a run that ended well. A runner
	 * says nothing about a file that its config excludes: the check would call it passed.
	 */
	leftOut?(outcome: CommandOutcome): number;
	cleanup(): void;
};

/** One run over candidate test files, chosen by the pass record. */
export type SelectedJob = {
	kind: "selected";
	name: string;
	/** Repository-relative test files. */
	candidates: string[];
	/** False when the record cannot vouch for these inputs: every candidate runs and nothing is recorded. */
	trusted: boolean;
	/**
	 * True when the job may run beside another job: its tests write nothing into the repository.
	 * Every other job runs alone.
	 */
	canRunBeside: boolean;
	/** Starts one run over these repository-relative files. */
	prepare(files: string[]): PreparedRun;
};

export type PlainJob = { kind: "plain"; name: string; spec: CommandSpec };

export type TestJob = SelectedJob | PlainJob;

export type JobDependencies = {
	spawn: Spawn;
	record: RecordPort | undefined;
	checkAll: boolean;
	isAborted(): boolean;
	print(text: string): void;
};

export type JobResult = {
	name: string;
	ran: number;
	skipped: number;
	milliseconds: number;
	failed: boolean;
};

/** The command did not start, or a signal ended it. */
function wasStopped(outcome: CommandOutcome): boolean {
	return outcome.error !== undefined || outcome.signal !== null;
}

export function isFailure(outcome: CommandOutcome): boolean {
	return (
		outcome.error !== undefined ||
		outcome.signal !== null ||
		outcome.status !== RUNNER_OUTCOME_OK
	);
}

function describeExit(outcome: CommandOutcome): string {
	if (outcome.error !== undefined) return `did not start: ${outcome.error}`;
	if (outcome.signal !== null) return `killed by ${outcome.signal}`;
	return `exit ${outcome.status ?? "unknown"}`;
}

function formatSeconds(milliseconds: number): string {
	return `${(milliseconds / MILLISECONDS_PER_SECOND).toFixed(1)} s`;
}

/** The candidates to run: all of them when the record cannot vouch, else those without a pass. */
export function selectFiles(
	candidates: readonly string[],
	options: {
		checkAll: boolean;
		trusted: boolean;
		hasPassed(testFile: string): boolean;
	}
): { run: string[]; skipped: string[] } {
	if (options.checkAll || !options.trusted) {
		return { run: [...candidates], skipped: [] };
	}
	const run: string[] = [];
	const skipped: string[] = [];
	for (const file of candidates) {
		(options.hasPassed(file) ? skipped : run).push(file);
	}
	return { run, skipped };
}

/** Splits file arguments into groups within the budget of total length and the number of files. A file longer than the budget gets a group of its own. */
export function chunkArguments(
	files: readonly string[],
	budget: number,
	maximumFiles: number
): string[][] {
	const chunks: string[][] = [];
	let current: string[] = [];
	let length = 0;
	for (const file of files) {
		const cost = file.length + 1;
		const isFull = current.length >= maximumFiles || length + cost > budget;
		if (current.length > 0 && isFull) {
			chunks.push(current);
			current = [];
			length = 0;
		}
		current.push(file);
		length += cost;
	}
	if (current.length > 0) chunks.push(current);
	return chunks;
}

/** The output of one captured command, as one block: its header, its output, and its failure line. */
export function stepBlock(spec: CommandSpec, outcome: CommandOutcome): string {
	const header = `── ${spec.name} · ${formatSeconds(outcome.milliseconds)} ──`;
	const body = outcome.output.trimEnd();
	const failure = isFailure(outcome)
		? `check:affected: ${spec.name} failed (${describeExit(outcome)})`
		: "";
	return `${[header, body, failure].filter((part) => part !== "").join("\n")}\n`;
}

/**
 * Runs read-only steps at the same time. Each output is printed in one piece,
 * in the order of `specs`, as soon as it and every step before it have ended.
 */
export async function runReadOnlySteps(
	specs: CommandSpec[],
	spawn: Spawn,
	print: (text: string) => void
): Promise<CommandOutcome[]> {
	const done = new Map<number, CommandOutcome>();
	let printed = 0;
	function flush(): void {
		while (printed < specs.length) {
			const outcome = done.get(printed);
			if (outcome === undefined) return;
			print(stepBlock(specs[printed], outcome));
			printed += 1;
		}
	}
	return Promise.all(
		specs.map(async (spec, index) => {
			const outcome = await spawn(spec);
			done.set(index, outcome);
			flush();
			return outcome;
		})
	);
}

/** A selected job with the candidates it runs now and the ones the record vouches for. */
export type PlannedSelectedJob = {
	job: SelectedJob;
	run: string[];
	skipped: string[];
};

/** A job of the run, in order: a selected one with its selection, or a plain step. */
export type PlannedTestJob =
	| { kind: "selected"; planned: PlannedSelectedJob }
	| { kind: "plain"; job: PlainJob };

/** The candidates a selected job runs. It reads the record and starts nothing, so it can run early. */
export function planSelectedJob(
	job: SelectedJob,
	dependencies: JobDependencies
): PlannedSelectedJob {
	const { record } = dependencies;
	const selection = selectFiles(job.candidates, {
		checkAll: dependencies.checkAll,
		trusted: job.trusted,
		hasPassed: (file) => record?.hasPassed(file) ?? false,
	});
	return { job, run: selection.run, skipped: selection.skipped };
}

/** False, with a message, when a run that ended well left out test files. */
function ranEveryFile(
	prepared: PreparedRun,
	outcome: CommandOutcome,
	dependencies: JobDependencies
): boolean {
	const leftOut = isFailure(outcome) ? 0 : (prepared.leftOut?.(outcome) ?? 0);
	if (leftOut === 0) return true;
	dependencies.print(
		`check:affected: ${prepared.spec.name} failed: the runner left out ${leftOut} of the test files it was given. Does the package's test config exclude them?\n`
	);
	return false;
}

/** One run over some test files: what it vouches for, and whether it failed. */
async function runFiles(
	job: SelectedJob,
	files: string[],
	dependencies: JobDependencies
): Promise<boolean> {
	const recordingPort = job.trusted ? dependencies.record : undefined;
	const prepared = job.prepare(files);
	recordingPort?.snapshot(files);
	const outcome = await dependencies.spawn(prepared.spec);
	const hasRunAll = ranEveryFile(prepared, outcome, dependencies);
	// A run that was stopped vouches for nothing; the job decides what a failed one still
	// vouches for. The passes are read before the run's directory is removed.
	const canVouch = hasRunAll && !wasStopped(outcome);
	const passes = canVouch ? prepared.passesOf(outcome) : [];
	prepared.cleanup();
	if (!dependencies.isAborted()) recordingPort?.record(passes);
	return isFailure(outcome) || !hasRunAll;
}

/** Runs one planned selected job: its files to run, in chunks, then records the passes. */
export async function runSelectedJob(
	planned: PlannedSelectedJob,
	dependencies: JobDependencies
): Promise<JobResult> {
	const started = Date.now();
	const { job } = planned;
	let ran = 0;
	let hasFailed = false;
	if (planned.run.length > 0) {
		dependencies.print(
			`check:affected: ${job.name}: ${planned.run.length} of ${job.candidates.length} candidate test file(s) to run\n`
		);
	}
	const chunks = chunkArguments(planned.run, ARGUMENT_BUDGET, FILES_PER_RUN);
	for (const chunk of chunks) {
		if (dependencies.isAborted()) break;
		if (await runFiles(job, chunk, dependencies)) hasFailed = true;
		ran += chunk.length;
	}
	return {
		name: job.name,
		ran,
		skipped: planned.skipped.length,
		milliseconds: Date.now() - started,
		failed: hasFailed,
	};
}

/** Runs a plain step (one command, no record). Its output goes to the terminal. */
export async function runPlainJob(
	job: PlainJob,
	dependencies: JobDependencies
): Promise<JobResult> {
	dependencies.print(`check:affected: ${job.name}\n`);
	const outcome = await dependencies.spawn(job.spec);
	return {
		name: job.name,
		ran: 0,
		skipped: 0,
		milliseconds: outcome.milliseconds,
		failed: isFailure(outcome),
	};
}

export function summaryLines(options: {
	steps: { name: string; milliseconds: number }[];
	filesRun: number;
	filesSkipped: number;
	aborted: boolean;
}): string[] {
	const lines: string[] = [];
	if (options.filesRun === 0 && options.filesSkipped === 0) {
		lines.push("check:affected: no test files affected");
	} else if (options.filesRun === 0) {
		lines.push(
			`check:affected: nothing had to run: all ${options.filesSkipped} affected test file(s) passed before`
		);
	} else {
		lines.push(
			`check:affected: ${options.filesRun} test file(s) run, ${options.filesSkipped} skipped as already passed`
		);
	}
	const times = options.steps
		.map((step) => `${step.name} ${formatSeconds(step.milliseconds)}`)
		.join(" · ");
	if (times !== "") lines.push(`check:affected: time: ${times}`);
	if (options.aborted) {
		lines.push(
			"check:affected: interrupted; the passes of the runs that ended are kept"
		);
	}
	return lines;
}

/** A job with at most this many files to run may share the small lane. */
export const SMALL_JOB_FILES = 4;

/** The order of the jobs, by index: `main` and `small` side by side, then `alone`, one by one. */
export type Lanes = { alone: number[]; main: number[]; small: number[] };

/**
 * Splits the jobs into lanes. A job that may not run beside another one (a runner that may write
 * into a package's `src/`, or a plain step) runs alone. Of the others, the ones with few files
 * form the small lane; the one with the most files is never among them.
 */
export function lanesOf(planned: readonly PlannedTestJob[]): Lanes {
	const lanes: Lanes = { alone: [], main: [], small: [] };
	const shared: { index: number; files: number }[] = [];
	planned.forEach((item, index) => {
		if (item.kind === "selected" && item.planned.job.canRunBeside) {
			shared.push({ index, files: item.planned.run.length });
		} else lanes.alone.push(index);
	});
	const mostFiles = Math.max(0, ...shared.map(({ files }) => files));
	const biggest = shared.find(({ files }) => files === mostFiles);
	for (const job of shared) {
		const isSmall = job !== biggest && job.files <= SMALL_JOB_FILES;
		(isSmall ? lanes.small : lanes.main).push(job.index);
	}
	return lanes;
}

/**
 * Runs the test jobs in the lanes of `lanesOf`. The two lanes write nothing into the repository,
 * so they start at once, next to the read-only steps. The jobs that run alone wait for both
 * lanes and for `stepsDone`. The output of a test run is captured: it is printed in one block when the
 * run ends, and it tells how many files ran. An interrupt stops every lane. The results come in the order of the jobs. An error in
 * one lane comes out only after the other one and the steps have ended, so no run is left behind.
 */
export async function runTestJobs(
	planned: PlannedTestJob[],
	dependencies: JobDependencies,
	stepsDone: Promise<unknown>
): Promise<JobResult[]> {
	const lanes = lanesOf(planned);
	const capturing: JobDependencies = {
		...dependencies,
		spawn: async (spec) => {
			const outcome = await dependencies.spawn({
				...spec,
				capture: true,
			});
			dependencies.print(stepBlock(spec, outcome));
			return outcome;
		},
	};
	const results = new Map<number, JobResult>();
	async function runLane(indices: number[]): Promise<void> {
		for (const index of indices) {
			if (dependencies.isAborted()) break;
			const item = planned[index];
			results.set(
				index,
				item.kind === "selected"
					? await runSelectedJob(item.planned, capturing)
					: await runPlainJob(item.job, dependencies)
			);
		}
	}
	const main = runLane(lanes.main);
	const small = runLane(lanes.small);
	await Promise.allSettled([main, small, stepsDone]);
	await main;
	await small;
	await runLane(lanes.alone);
	return [...results.entries()]
		.sort(([left], [right]) => left - right)
		.map(([, result]) => result);
}

/** What a run plans after the read-only steps have started. */
export type ChecksPlan = {
	record: RecordPort | undefined;
	jobs: TestJob[];
	/** Runs after the tests, when no run was interrupted: the record's housekeeping. */
	finish?: () => void;
};

export type ChecksOptions = {
	steps: CommandSpec[];
	plan: () => Promise<ChecksPlan>;
	spawn: Spawn;
	print: (text: string) => void;
	checkAll: boolean;
	isAborted: () => boolean;
};

/** The planned jobs with what runs them: the planning's record and its housekeeping. */
type PlannedChecks = {
	dependencies: JobDependencies;
	planned: PlannedTestJob[];
	finish: (() => void) | undefined;
};

/** The plan, then each job's selection, with a turn of the event loop between them. */
async function planTests(options: ChecksOptions): Promise<PlannedChecks> {
	const plan = await options.plan();
	const dependencies: JobDependencies = {
		spawn: options.spawn,
		record: plan.record,
		checkAll: options.checkAll,
		isAborted: options.isAborted,
		print: options.print,
	};
	const planned: PlannedTestJob[] = [];
	for (const job of plan.jobs) {
		await Bun.sleep(0);
		planned.push(
			job.kind === "selected"
				? {
						kind: "selected",
						planned: planSelectedJob(job, dependencies),
					}
				: { kind: "plain", job }
		);
	}
	return { dependencies, planned, finish: plan.finish };
}

/**
 * The run after the steps are chosen. The read-only steps start first. Planning and each job's
 * selection run meanwhile, with a turn of the event loop between them so that a child's end is
 * seen in time. The tests start when the plan is ready (see `runTestJobs`): one long test file
 * uses one core, and waiting for the steps would add their time to it. If planning throws, the
 * steps are awaited before the error comes out.
 */
export async function runAffectedChecks(
	options: ChecksOptions
): Promise<{ stepOutcomes: CommandOutcome[]; results: JobResult[] }> {
	const stepsDone = runReadOnlySteps(
		options.steps,
		options.spawn,
		options.print
	);
	const planning = planTests(options);
	const [plan] = await Promise.allSettled([planning]);
	if (plan.status === "rejected") await stepsDone;
	const planned = await planning;
	const results = options.isAborted()
		? []
		: await runTestJobs(planned.planned, planned.dependencies, stepsDone);
	const stepOutcomes = await stepsDone;
	if (!options.isAborted()) planned.finish?.();
	return { stepOutcomes, results };
}
