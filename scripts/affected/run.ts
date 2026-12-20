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

export type CommandSpec = {
	name: string;
	command: string;
	args: string[];
	cwd: string;
	env?: NodeJS.ProcessEnv;
	/** Read the output, so it can be printed whole later. Otherwise it goes to the terminal. */
	capture: boolean;
};

export type CommandOutcome = {
	status: number | null;
	signal: string | null;
	error: string | undefined;
	output: string;
	milliseconds: number;
};

type Spawn = (spec: CommandSpec) => Promise<CommandOutcome>;

type RecordPort = Pick<
	PassRecord,
	"hasPassed" | "snapshot" | "record" | "needsRunList"
>;

export type PreparedRun = {
	spec: CommandSpec;
	/** The passes of this run, read after it ended. Empty when nothing can be trusted. */
	passesOf(outcome: CommandOutcome): PassRun[];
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
	/** True when the runner can list the files that each test loaded. */
	canListFiles: boolean;
	/** Starts one run over these repository-relative files, with the list of what each loaded or without. */
	prepare(files: string[], hasRunList: boolean): PreparedRun;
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

/** Splits file arguments into groups whose total length stays within the budget. A file longer than the budget gets a group of its own. */
export function chunkArguments(
	files: readonly string[],
	budget: number
): string[][] {
	const chunks: string[][] = [];
	let current: string[] = [];
	let length = 0;
	for (const file of files) {
		const cost = file.length + 1;
		if (current.length > 0 && length + cost > budget) {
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

function stepBlock(spec: CommandSpec, outcome: CommandOutcome): string {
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

/**
 * From how many glob tests on a run lists the files that each test loaded. The list takes
 * about 6 s a run and makes page tests a third slower. With it, a later edit of a module
 * reruns only the tests that loaded it, which pays when most backend tests run anyway.
 */
export const RUN_LIST_MINIMUM = 60;

type RunGroup = { files: string[]; hasRunList: boolean };

/** One plain run, and one that lists loaded files when enough of the tests gain from it. */
function groupsOf(
	job: SelectedJob,
	files: string[],
	record: RecordPort | undefined
): RunGroup[] {
	const listed =
		job.canListFiles && record !== undefined
			? files.filter((file) => record.needsRunList(file))
			: [];
	if (listed.length < RUN_LIST_MINIMUM) {
		return [{ files, hasRunList: false }];
	}
	const listedFiles = new Set(listed);
	return [
		{
			files: files.filter((file) => !listedFiles.has(file)),
			hasRunList: false,
		},
		{ files: listed, hasRunList: true },
	];
}

/** Runs one selected job: its candidates minus the passed ones, in chunks, then records the passes. */
export async function runSelectedJob(
	job: SelectedJob,
	dependencies: JobDependencies
): Promise<JobResult> {
	const started = Date.now();
	const { record } = dependencies;
	const selection = selectFiles(job.candidates, {
		checkAll: dependencies.checkAll,
		trusted: job.trusted,
		hasPassed: (file) => record?.hasPassed(file) ?? false,
	});
	const recordingPort = job.trusted ? record : undefined;
	let ran = 0;
	let hasFailed = false;
	if (selection.run.length > 0) {
		dependencies.print(
			`check:affected: ${job.name}: ${selection.run.length} of ${job.candidates.length} candidate test file(s) to run\n`
		);
	}
	const runs = groupsOf(job, selection.run, recordingPort).flatMap((group) =>
		chunkArguments(group.files, ARGUMENT_BUDGET).map((chunk) => ({
			chunk,
			hasRunList: group.hasRunList,
		}))
	);
	for (const { chunk, hasRunList } of runs) {
		if (dependencies.isAborted()) break;
		const prepared = job.prepare(chunk, hasRunList);
		recordingPort?.snapshot(chunk);
		const outcome = await dependencies.spawn(prepared.spec);
		// Only a run that exited 0 can vouch for a pass. The passes are read
		// before the run's directory is removed.
		const passes = isFailure(outcome) ? [] : prepared.passesOf(outcome);
		prepared.cleanup();
		ran += chunk.length;
		if (!dependencies.isAborted()) recordingPort?.record(passes);
		if (isFailure(outcome)) hasFailed = true;
	}
	return {
		name: job.name,
		ran,
		skipped: selection.skipped.length,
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
		lines.push("check:affected: interrupted, nothing recorded");
	}
	return lines;
}
