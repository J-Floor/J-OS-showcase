/**
 * Runs many changes to one module in one process: the module holds them all,
 * switched off, and each change gets its own copy of the test files that
 * switches it on. Starting the runner costs more than most test files do, so
 * this is several times faster than one run per change.
 *
 * What a batch cannot judge gets a run of its own: a change no switch fits
 * around, code that ran before its switch was set, a batch that hung.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { chunked } from "../../apps/web/src/lib/chunks.ts";

import { runTests } from "./checkout.ts";
import {
	type Mutant,
	type RunOutcome,
	type TestReport,
	verdictOf,
} from "./mutants.ts";
import { editOf, switched, withEdit } from "./switching.ts";

/** Copies of test files in one process. */
const COPIES_PER_RUN = 60;
const BATCH_AIM_MILLISECONDS = 120_000;
const BATCH_LIMIT_MILLISECONDS = 300_000;
/** A loaded machine is slower than when the files were measured. */
const SLOWDOWN = 5;
const SWITCHES = ".mutants";
const TEST_EXTENSION = /\.test(\.tsx?)$/;
/** The copy that switches nothing on: its tests must pass, or the switches
 *  themselves changed what the module does. */
const NONE = "none";
const LATE_MESSAGE = "the module ran before its change was switched on";

export type BatchPlace = {
	checkout: string;
	workspace: string;
	/** Skip the rest of a test file after its first failure. */
	isStoppingEarly: boolean;
	/** How long each test file takes, where that was measured. */
	durations?: ReadonlyMap<string, number>;
};

/** One change's outcome on the given test files. */
export type Judgement = { mutant: Mutant; outcome: RunOutcome };

const INVALID: RunOutcome = {
	isTimedOut: false,
	exitCode: 1,
	report: undefined,
};

/** One from each list in turn, so that no list uses up a limited run. */
export function interleaved<Item>(lists: readonly Item[][]): Item[] {
	const longest = Math.max(0, ...lists.map((list) => list.length));
	return Array.from({ length: longest }, (_, index) =>
		lists.flatMap((list) => list.slice(index, index + 1))
	).flat();
}

function copyOf(test: string, id: string): string {
	return test.replace(TEST_EXTENSION, `.zz${id}.test$1`);
}

/** The module a copy imports first: it switches the change on. */
function switchSource(id: string, isStoppingEarly: boolean): string {
	const stop = `
import { beforeEach } from "vitest";
let hasFailed = false;
beforeEach(({ skip, onTestFailed }) => {
	if (hasFailed) skip();
	onTestFailed(() => {
		hasFailed = true;
	});
});
`;
	return `${isStoppingEarly ? stop : ""}
if (globalThis.__isMutantLate || globalThis.__mutant !== undefined)
	throw new Error("${LATE_MESSAGE}");
globalThis.__mutant = "${id}";
`;
}

/** The test file with that import first, below a first-line `// @…` setting. */
function withSwitch(source: string, specifier: string): string {
	const lines = source.split("\n");
	const head = (lines[0] ?? "").startsWith("//") ? 1 : 0;
	return [
		...lines.slice(0, head),
		`import "${specifier}";`,
		...lines.slice(head),
	].join("\n");
}

/** Writes the copies for one change and returns their names. */
function writeCopies(
	root: string,
	tests: readonly string[],
	id: string,
	isStoppingEarly: boolean
): string[] {
	return tests.map((test, index) => {
		const switchFile = path.posix.join(SWITCHES, `${id}-${index}.ts`);
		writeFileSync(
			path.join(root, switchFile),
			switchSource(id, isStoppingEarly)
		);
		const copy = copyOf(test, id);
		const relative = path.posix.relative(
			path.posix.dirname(test),
			switchFile
		);
		const specifier = relative.startsWith(".") ? relative : `./${relative}`;
		writeFileSync(
			path.join(root, copy),
			withSwitch(readFileSync(path.join(root, test), "utf8"), specifier)
		);
		return copy;
	});
}

/** The part of a batch's report about one change. */
function partOf(report: TestReport, id: string): RunOutcome {
	const testResults = report.testResults.filter((file) =>
		file.name.includes(`.zz${id}.test.`)
	);
	const isRed = testResults.some((file) => file.status === "failed");
	return {
		isTimedOut: false,
		exitCode: isRed ? 1 : 0,
		report: { testResults },
	};
}

function isLate(outcome: RunOutcome): boolean {
	return (
		outcome.report?.testResults.some((file) =>
			file.message?.includes(LATE_MESSAGE)
		) ?? false
	);
}

/** The time one run of these test files takes; 0 where it is not known. */
function durationOf(place: BatchPlace, tests: readonly string[]): number {
	return tests.reduce(
		(total, test) => total + (place.durations?.get(test) ?? 0),
		0
	);
}

function limitOf(
	place: BatchPlace,
	tests: readonly string[],
	copies: number
): number {
	return Math.max(
		BATCH_LIMIT_MILLISECONDS,
		durationOf(place, tests) * copies * SLOWDOWN
	);
}

/** Runs one batch. A change without a trustworthy outcome is left out. */
async function runBatch(
	place: BatchPlace,
	tests: readonly string[],
	mutants: readonly Mutant[]
): Promise<Judgement[]> {
	const root = path.join(place.checkout, place.workspace);
	mkdirSync(path.join(root, SWITCHES), { recursive: true });
	const copies = [NONE, ...mutants.map((mutant) => mutant.mutant_id)].flatMap(
		(id) => writeCopies(root, tests, id, place.isStoppingEarly)
	);
	const { report } = await runTests(place.checkout, copies, {
		workspace: place.workspace,
		isBailing: false,
		limit: limitOf(place, tests, mutants.length + 1),
	});
	for (const copy of copies) rmSync(path.join(root, copy));
	rmSync(path.join(root, SWITCHES), { recursive: true });
	if (report === undefined) return [];
	const unchanged = partOf(report, NONE);
	if (
		unchanged.report?.testResults.length !== tests.length ||
		verdictOf(unchanged) !== "survived"
	)
		return [];
	return mutants
		.map((mutant) => ({
			mutant,
			outcome: partOf(report, mutant.mutant_id),
		}))
		.filter(
			({ outcome }) =>
				outcome.report?.testResults.length === tests.length &&
				!isLate(outcome)
		);
}

async function runAlone(
	place: BatchPlace,
	tests: readonly string[],
	mutant: Mutant
): Promise<Judgement> {
	const file = path.join(place.checkout, place.workspace, mutant.file);
	const source = readFileSync(file);
	const edit = editOf(mutant.file, source, mutant);
	if (edit === undefined) return { mutant, outcome: INVALID };
	writeFileSync(file, withEdit(source.toString(), edit));
	const outcome = await runTests(place.checkout, [...tests], {
		workspace: place.workspace,
		isBailing: place.isStoppingEarly,
		limit: limitOf(place, tests, 1),
	});
	writeFileSync(file, source);
	return { mutant, outcome };
}

/** How many changes one process takes: few enough to end in good time. */
function batchSize(place: BatchPlace, tests: readonly string[]): number {
	const byCopies = Math.floor(COPIES_PER_RUN / tests.length);
	const byTime = Math.floor(
		BATCH_AIM_MILLISECONDS / Math.max(1, durationOf(place, tests))
	);
	return Math.max(1, Math.min(byCopies, byTime));
}

/** Runs the test files on each change to one module, all of one batch. */
export async function judgeBatch(
	place: BatchPlace,
	tests: readonly string[],
	mutants: readonly Mutant[]
): Promise<Judgement[]> {
	const [first] = mutants;
	const file = path.join(place.checkout, place.workspace, first.file);
	const original = readFileSync(file);
	const { source, inside, invalid } = switched(first.file, original, mutants);
	writeFileSync(file, source);
	const judged =
		inside.length > 0 ? await runBatch(place, tests, inside) : [];
	writeFileSync(file, original);
	judged.push(...invalid.map((mutant) => ({ mutant, outcome: INVALID })));
	const done = new Set(judged.map(({ mutant }) => mutant.mutant_id));
	for (const mutant of mutants)
		if (!done.has(mutant.mutant_id))
			judged.push(await runAlone(place, tests, mutant));
	return judged;
}

/** What no test noticed, and the rest. */
function split(judged: readonly Judgement[]): [Judgement[], Judgement[]] {
	function isMissed({ outcome }: Judgement): boolean {
		return verdictOf(outcome) === "survived";
	}
	return [
		judged.filter((entry) => isMissed(entry)),
		judged.filter((entry) => !isMissed(entry)),
	];
}

/**
 * Runs changes to one module through its test stages: what no test of a stage
 * noticed goes on to the next one.
 */
export async function judgeInStages(
	place: BatchPlace,
	stages: readonly string[][],
	mutants: readonly Mutant[]
): Promise<Judgement[]> {
	const settled: Judgement[] = [];
	let open: readonly Mutant[] = mutants;
	for (const [index, tests] of stages.entries()) {
		const judged: Judgement[] = [];
		const batches = chunked(open, batchSize(place, tests));
		for (const batch of batches)
			judged.push(...(await judgeBatch(place, tests, batch)));
		const isLast = index === stages.length - 1;
		const [missed, noticed] = split(judged);
		settled.push(...noticed, ...(isLast ? missed : []));
		open = missed.map(({ mutant }) => mutant);
	}
	return settled;
}
