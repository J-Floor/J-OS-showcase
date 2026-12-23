/**
 * Runs changes on test files, many in one process. A test file is loaded once
 * and its tests run under one change after the other (`looped.ts`). A change
 * to code that runs at import gets a copy of the file of its own.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { runTests } from "./checkout.ts";
import {
	CONTROL,
	HIT,
	looped,
	type Turn,
	turnOf,
	turnSwitch,
	WARM_UP,
} from "./looped.ts";
import type { TestReport } from "./mutants.ts";

const SWITCHES = ".mutants";
const TEST_EXTENSION = /\.test(\.tsx?)$/;
const REACH = "@@reach";
const REACHED = /@@reached:(.*)@@/s;
const LATE_MESSAGE = "the change ran before it was switched on";
/** A report does not count the time before the first test in full. */
const LEAST_LOADING_MILLISECONDS = 1500;
const LIMIT_FACTOR = 3;
const LIMIT_EXTRA_MILLISECONDS = 45_000;

type FileReport = TestReport["testResults"][number];

export type JobPlace = { checkout: string; workspace: string; jobs: number };

/** Work on one test file: turns in one load of it, or one change alone. */
export type Job = {
	/** From the workspace package. */
	file: string;
	/** How long it should take, in milliseconds. */
	cost: number;
} & ({ turns: Turn[] } | { alone: string });

/** What a test file said about one change, by the full names of its tests. */
export type Outcome =
	| { kind: "ran"; failed: string[]; passed: string[] }
	/** The change made a test run forever. */
	| { kind: "hung" }
	/** Nothing to learn: the file must run alone, or not at all. */
	| { kind: "unusable" };

export type Outcomes = Map<string, Outcome>;

export function outcomeKey(file: string, id: string): string {
	return `${id} ${file}`;
}

/** What one test file is made of. */
export type Measured = {
	/** The changes in code that ran while the file loaded. */
	atImport: Set<string>;
	/** The changes that each test reaches, and its time in milliseconds. */
	tests: Map<string, { reached: Set<string>; duration: number }>;
	/** The time that loading takes. */
	loading: number;
};

/** The last test of a measured copy. It fails on purpose: its message is the
 *  way out of an environment that may have no file system. */
const REACH_TEST = `
import { test as __lastTest } from "vitest";
__lastTest("${REACH}", () => {
	throw new Error("@@reached:" + JSON.stringify(globalThis.__reachedBy) + "@@");
});
`;
const REACH_SWITCH = `
import { afterEach, beforeEach } from "vitest";
const reachedBy = (globalThis.__reachedBy = { atImport: undefined, tests: {} });
beforeEach(() => {
	reachedBy.atImport ??= [...(globalThis.__reached ?? [])];
	globalThis.__reached = new Set();
});
afterEach(({ task }) => {
	const known = reachedBy.tests[task.fullTestName] ?? [];
	reachedBy.tests[task.fullTestName] = [
		...new Set([...known, ...globalThis.__reached]),
	];
});
`;

/** The test file with that import first, below a first-line `// @…` setting. */
export function withFirstImport(source: string, specifier: string): string {
	const lines = source.split("\n");
	const head = (lines[0] ?? "").startsWith("//") ? 1 : 0;
	return [
		...lines.slice(0, head),
		`import "${specifier}";`,
		...lines.slice(head),
	].join("\n");
}

/** A copy to write: its text, and the module that it imports first. */
type Copy = { file: string; text: string; first: string };

/** Writes the copies, runs them in one process and removes them. Returns one
 *  report per copy, or nothing when the process did not end in time. */
async function runCopies(
	place: JobPlace,
	copies: readonly Copy[],
	limit: number
): Promise<(FileReport | undefined)[] | undefined> {
	const root = path.join(place.checkout, place.workspace);
	mkdirSync(path.join(root, SWITCHES), { recursive: true });
	const names = copies.map(({ file, text, first }, index) => {
		const switchFile = path.posix.join(SWITCHES, `${index}.ts`);
		writeFileSync(path.join(root, switchFile), first);
		const folder = path.posix.dirname(file);
		const relative = path.posix.relative(folder, switchFile);
		const name = file.replace(TEST_EXTENSION, `.zz${index}.test$1`);
		writeFileSync(
			path.join(root, name),
			withFirstImport(
				text,
				relative.startsWith(".") ? relative : `./${relative}`
			)
		);
		return name;
	});
	const { report } = await runTests(place.checkout, names, {
		workspace: place.workspace,
		isBailing: false,
		jobs: place.jobs,
		limit,
	});
	for (const name of names) rmSync(path.join(root, name));
	rmSync(path.join(root, SWITCHES), { recursive: true });
	if (report === undefined) return undefined;
	return names.map((name) =>
		report.testResults.find((file) => file.name.endsWith(`/${name}`))
	);
}

function titlesOf(test: FileReport["assertionResults"][number]): string[] {
	return [...test.ancestorTitles, test.title];
}

/** Reads a measured copy, or nothing when a test of its own failed. */
export function measuredIn(report: FileReport): Measured | undefined {
	const failed = report.assertionResults.filter(
		(test) => test.status === "failed"
	);
	if (failed.length !== 1) return undefined;
	const text = REACHED.exec(failed[0].failureMessages.join("\n"))?.[1];
	if (text === undefined) return undefined;
	const { atImport, tests } = JSON.parse(text) as {
		atImport?: string[];
		tests: Record<string, string[]>;
	};
	const passed = report.assertionResults.filter(
		(test) => test.status === "passed"
	);
	const inTests = passed.reduce((sum, test) => sum + (test.duration ?? 0), 0);
	return {
		atImport: new Set(atImport),
		tests: new Map(
			passed.map((test) => {
				const name = titlesOf(test).join(" > ");
				const reached = new Set(tests[name]);
				return [name, { reached, duration: test.duration ?? 0 }];
			})
		),
		loading: Math.max(
			LEAST_LOADING_MILLISECONDS,
			report.endTime - report.startTime - inTests
		),
	};
}

/** Runs each test file once with no change on. A file that is red, or that the
 *  switches disturb, is left out. */
export async function measure(
	place: JobPlace,
	files: readonly string[],
	limit: number
): Promise<Map<string, Measured>> {
	const found = new Map<string, Measured>();
	if (files.length === 0) return found;
	const root = path.join(place.checkout, place.workspace);
	const reports = await runCopies(
		place,
		files.map((file) => ({
			file,
			text: readFileSync(path.join(root, file), "utf8") + REACH_TEST,
			first: REACH_SWITCH,
		})),
		limit
	);
	for (const [index, file] of files.entries()) {
		const report = reports?.[index];
		const one = report === undefined ? undefined : measuredIn(report);
		if (one !== undefined) found.set(file, one);
	}
	return found;
}

function namesIn(report: FileReport, status: string): string[] {
	return report.assertionResults
		.filter((test) => test.status === status)
		.map((test) => titlesOf(test).join(" > "));
}

type Ran = { failed: string[]; passed: string[] };

/** What each turn's tests did, by the id of the turn. */
function byTurn(report: FileReport | undefined): Map<string, Ran> {
	const turns = new Map<string, Ran>();
	const results = report?.assertionResults ?? [];
	for (const test of results) {
		const turn = turnOf(titlesOf(test));
		if (turn === undefined) continue;
		const known = turns.get(turn.id) ?? { failed: [], passed: [] };
		turns.set(turn.id, known);
		if (test.status === "failed") known.failed.push(turn.name);
		if (test.status === "passed") known.passed.push(turn.name);
	}
	return turns;
}

/**
 * Reads what each turn did. A test that is red in the control turn, with no
 * change on, was left broken by an earlier turn: its failures do not count. A
 * turn does not count when none of its tests ran the change.
 */
export function turnOutcomes(
	turns: readonly Turn[],
	report: FileReport | undefined
): Map<string, Outcome> {
	const ran = byTurn(report);
	const control = ran.get(CONTROL);
	return new Map(
		turns.map((turn): [string, Outcome] => [
			turn.id,
			turnOutcome(turn, ran.get(turn.id), control),
		])
	);
}

function turnOutcome(
	turn: Turn,
	ran: Ran | undefined,
	control: Ran | undefined
): Outcome {
	if (ran === undefined || control === undefined || !ran.passed.includes(HIT))
		return { kind: "unusable" };
	const failed = ran.failed.filter((name) => !control.failed.includes(name));
	const passed = ran.passed.filter((name) => name !== HIT);
	const didAllPass = passed.length >= turn.tests.length;
	const isStopped = turn.isStoppingEarly === true && failed.length > 0;
	const didAllCount = failed.length + passed.length >= turn.tests.length;
	return didAllPass || isStopped || didAllCount
		? { kind: "ran", failed, passed }
		: { kind: "unusable" };
}

/** Reads the copy of one change. A file that does not load any more counts as
 *  failed: every one of its tests notices that. */
export function aloneOutcome(report: FileReport | undefined): Outcome {
	const isLate = report?.message?.includes(LATE_MESSAGE) ?? false;
	if (report === undefined || isLate) return { kind: "unusable" };
	const failed = namesIn(report, "failed");
	if (report.status === "failed" && failed.length === 0)
		return { kind: "ran", failed: [report.name], passed: [] };
	return { kind: "ran", failed, passed: namesIn(report, "passed") };
}

function copyOf(place: JobPlace, job: Job): Copy | undefined {
	const { file } = job;
	const source = readFileSync(
		path.join(place.checkout, place.workspace, file),
		"utf8"
	);
	if ("alone" in job)
		return {
			file,
			text: source,
			first: `
if (globalThis.__reached?.has("${job.alone}")) throw new Error("${LATE_MESSAGE}");
globalThis.__mutant = "${job.alone}";
`,
		};
	const tests = [...new Set(job.turns.flatMap((turn) => turn.tests))];
	const turns = [
		{ id: WARM_UP, tests },
		...job.turns,
		{ id: CONTROL, tests },
	];
	const text = looped(file, source, turns);
	return text === undefined
		? undefined
		: { file, text, first: turnSwitch(turns) };
}

/** Two halves of the work, or nothing when it is one change on one file. */
function halvesOf(jobs: readonly Job[]): Job[][] | undefined {
	if (jobs.length > 1) {
		const middle = Math.ceil(jobs.length / 2);
		return [jobs.slice(0, middle), jobs.slice(middle)];
	}
	const [job] = jobs;
	if ("alone" in job || job.turns.length < 2) return undefined;
	const middle = Math.ceil(job.turns.length / 2);
	return [job.turns.slice(0, middle), job.turns.slice(middle)].map(
		(turns) => [{ ...job, turns }]
	);
}

function idsOf(job: Job): string[] {
	return "alone" in job ? [job.alone] : job.turns.map(({ id }) => id);
}

/**
 * Runs the jobs in one process. A change can make a test run forever, and the
 * process with it: then each half runs again on its own, until the change that
 * hangs stands alone. What the deadline cuts off has no outcome.
 */
export async function runJobs(
	place: JobPlace,
	jobs: readonly Job[],
	deadline: number
): Promise<Outcomes> {
	const outcomes: Outcomes = new Map();
	if (jobs.length === 0 || Date.now() > deadline) return outcomes;
	const written = jobs.flatMap((job) => {
		const copy = copyOf(place, job);
		const lost = copy === undefined ? idsOf(job) : [];
		for (const id of lost)
			outcomes.set(outcomeKey(job.file, id), { kind: "unusable" });
		return copy === undefined ? [] : [{ job, copy }];
	});
	const cost = jobs.reduce((sum, job) => sum + job.cost, 0) / place.jobs;
	const reports = await runCopies(
		place,
		written.map(({ copy }) => copy),
		cost * LIMIT_FACTOR + LIMIT_EXTRA_MILLISECONDS
	);
	if (reports === undefined) {
		const halves = halvesOf(jobs);
		if (halves === undefined)
			return new Map([
				[outcomeKey(jobs[0].file, idsOf(jobs[0])[0]), { kind: "hung" }],
			]);
		for (const half of halves) {
			const found = await runJobs(place, half, deadline);
			for (const [key, outcome] of found) outcomes.set(key, outcome);
		}
		return outcomes;
	}
	for (const [index, { job }] of written.entries()) {
		const report = reports[index];
		const found =
			"alone" in job
				? new Map([[job.alone, aloneOutcome(report)]])
				: turnOutcomes(job.turns, report);
		for (const [id, outcome] of found)
			outcomes.set(outcomeKey(job.file, id), outcome);
	}
	return outcomes;
}
