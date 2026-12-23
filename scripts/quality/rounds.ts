/**
 * The pure part of the check of a branch: what is still to prove, which jobs
 * to run next for it, and what their outcomes settle.
 */
import { chunked } from "../../apps/web/src/lib/chunks.ts";

import { isTitled, type TestBlock } from "./changedTests.ts";
import {
	type Job,
	type Measured,
	type Outcome,
	outcomeKey,
	type Outcomes,
} from "./jobs.ts";
import type { Turn } from "./looped.ts";

/** A changed test: it must fail on one of the changes it reaches. */
export type TestItem = {
	kind: "test";
	file: string;
	block: TestBlock;
	/** Changes to try, the most telling first. */
	changes: Change[];
	state: "open" | "proven" | "unproven";
	tried: number;
};

/** A change for one test, with the tests to run on it. */
type Change = {
	id: string;
	tests: string[];
	/** Every other test of the file reaches it too: when all of them fail, it
	 *  breaks the module as a whole and proves nothing about one test. */
	isShared: boolean;
};

/** A change to a touched line: a test of one of these files must fail. */
export type CodeItem = {
	kind: "code";
	id: string;
	files: string[];
	/** The tests of the first file that already passed on it. */
	passed: string[];
	/** Where to confirm that no test notices, with a load of its own. */
	confirmIn: string | undefined;
	state: "open" | "noticed" | "missed" | "unknown";
};

export type Item = TestItem | CodeItem;

export type AllMeasured = ReadonlyMap<string, Measured>;

/** What the first round tries; each later one tries twice as much, as most
 *  items need little. */
const FIRST_CHANGES = 6;
/** Tests to try on a change to a line before all others of the file. */
const FIRST_TESTS = 5;
const TURNS_PER_JOB = 25;
/** Between the names around a test in its full name. */
const NAME_SEPARATOR = " > ";

/** Whether a full name is of this test: its title can hold a separator. */
function isOf(block: TestBlock, name: string): boolean {
	const parts = name.split(NAME_SEPARATOR);
	return parts.some((_, index) =>
		isTitled(block, parts.slice(index).join(NAME_SEPARATOR))
	);
}

/**
 * The changes that can tell something about one test: those it reaches while
 * it runs, the ones that few other tests reach first.
 */
export function changesFor(block: TestBlock, measured: Measured): Change[] {
	const names = [...measured.tests.keys()];
	const own = names.filter((name) => isOf(block, name));
	const others = names.filter((name) => !own.includes(name));
	function reaching(id: string, tests: readonly string[]): string[] {
		return tests.filter((name) =>
			measured.tests.get(name)?.reached.has(id)
		);
	}
	const ids = new Set(
		own.flatMap((name) => [...(measured.tests.get(name)?.reached ?? [])])
	);
	return [...ids]
		.map((id) => {
			const elsewhere = reaching(id, others);
			const isShared =
				others.length > 0 && elsewhere.length === others.length;
			const tests = [
				...reaching(id, own),
				...(isShared ? elsewhere : []),
			];
			return { id, tests, isShared, count: elsewhere.length };
		})
		.toSorted((left, right) => left.count - right.count)
		.map(({ id, tests, isShared }) => ({ id, tests, isShared }));
}

/** The test files to measure before the next round: the next one of each open
 *  change to a line. */
export function filesToMeasure(
	items: readonly Item[],
	measured: AllMeasured
): string[] {
	const next = items.flatMap((item) =>
		item.kind === "code" && item.state === "open"
			? item.files.slice(0, 1)
			: []
	);
	return [...new Set(next)].filter((file) => !measured.has(file));
}

/** What one round asks of one test file: turns, and changes to run alone. */
type Wanted = {
	turns: Map<string, Set<string>>;
	/** Turns that a changed test needs: its failure must be seen. */
	whole: Set<string>;
	alone: Set<string>;
};

function wantedOf(
	items: readonly Item[],
	round: number,
	measured: AllMeasured,
	alone: Set<string>
): Map<string, Wanted> {
	const byFile = new Map<string, Wanted>();
	function want(file: string, id: string, tests: readonly string[]): void {
		const wanted = byFile.get(file) ?? {
			turns: new Map<string, Set<string>>(),
			whole: new Set<string>(),
			alone: new Set<string>(),
		};
		byFile.set(file, wanted);
		if (tests.length === 0 || alone.has(outcomeKey(file, id)))
			wanted.alone.add(id);
		else
			wanted.turns.set(
				id,
				new Set([...(wanted.turns.get(id) ?? []), ...tests])
			);
	}
	for (const item of items) {
		if (item.state !== "open") continue;
		if (item.kind === "test") {
			const next = item.changes.slice(0, FIRST_CHANGES * 2 ** round);
			for (const { id, tests } of next) {
				want(item.file, id, tests);
				byFile.get(item.file)?.whole.add(id);
			}
			continue;
		}
		for (const file of nextFile(item, measured, alone).slice(0, 1))
			want(file, item.id, testsFor(item, measured.get(file)));
	}
	return byFile;
}

/** The files still to try. The first one is done when no test of it is left. */
function nextFile(
	item: CodeItem,
	measured: AllMeasured,
	alone: Set<string>
): string[] {
	const [file] = item.files;
	const isGoingOn =
		item.passed.length === 0 ||
		testsFor(item, measured.get(file)).length > 0;
	if (!isGoingOn) finishFile(item, alone);
	return item.files.filter((next) => measured.has(next));
}

/** Goes on to the next file. After the last one, a load of its own confirms
 *  that no test notices: in a shared load an earlier turn can hide a failure. */
function finishFile(item: CodeItem, alone: Set<string>): void {
	item.passed = [];
	item.files = item.files.slice(1);
	if (item.files.length > 0) return;
	if (item.confirmIn === undefined) item.state = "missed";
	else {
		item.files = [item.confirmIn];
		alone.add(outcomeKey(item.confirmIn, item.id));
		item.confirmIn = undefined;
	}
}

/** The tests to run on a change to a line: a few that reach little else, then
 *  the others that reach it. */
function testsFor(item: CodeItem, measured: Measured | undefined): string[] {
	const reaching = [...(measured?.tests ?? [])]
		.filter(([, { reached }]) => reached.has(item.id))
		.toSorted(
			([, left], [, right]) => left.reached.size - right.reached.size
		)
		.map(([name]) => name);
	if (item.passed.length === 0) return reaching.slice(0, FIRST_TESTS);
	return reaching.filter((name) => !item.passed.includes(name));
}

function timeOf(
	measured: Measured | undefined,
	turns: readonly Turn[]
): number {
	return turns
		.flatMap(({ tests }) => tests)
		.reduce(
			(sum, name) => sum + (measured?.tests.get(name)?.duration ?? 0),
			measured?.loading ?? 0
		);
}

/** What the choice of the next jobs rests on. */
export type Known = {
	measured: AllMeasured;
	/** Changes on files that need a load of their own. */
	alone: Set<string>;
	/** The time left, over all processors, in milliseconds. */
	budget: number;
};

/**
 * The next jobs for all open items, up to what fits in the time left: first
 * the turns, which are cheap, then the changes that need a load of their own.
 */
export function nextJobs(
	items: readonly Item[],
	round: number,
	{ measured, alone, budget }: Known
): Job[] {
	const wanted = [...wantedOf(items, round, measured, alone)];
	const looped = wanted.flatMap(([file, { turns, whole }]) =>
		chunked(
			[...turns].map(([id, tests]) => ({
				id,
				tests: [...tests],
				isStoppingEarly: !whole.has(id),
			})),
			TURNS_PER_JOB
		).map((batch) => ({
			file,
			turns: batch,
			cost: timeOf(measured.get(file), batch),
		}))
	);
	const single = wanted.flatMap(([file, { alone: ids }]) => {
		const one = measured.get(file);
		const all = [...(one?.tests.keys() ?? [])];
		const cost = timeOf(one, [{ id: "", tests: all }]);
		return [...ids].map((id) => ({ file, alone: id, cost }));
	});
	let left = budget;
	return [...looped, ...single].filter((job) => {
		if (job.cost > left) return false;
		left -= job.cost;
		return true;
	});
}

/** Takes what the jobs of a round say about each open item. A change whose
 *  turn says nothing gets a load of its own next, noted in `alone`. */
export function settle(
	items: readonly Item[],
	outcomes: Outcomes,
	alone: Set<string>
): void {
	for (const item of items) {
		if (item.state !== "open") continue;
		if (item.kind === "test") settleTest(item, outcomes, alone);
		else settleCode(item, outcomes, alone);
	}
}

/** Whether to try the change again with a load of its own. */
function mustRetry(key: string, outcome: Outcome, alone: Set<string>): boolean {
	if (outcome.kind !== "unusable" || alone.has(key)) return false;
	alone.add(key);
	return true;
}

function settleTest(
	item: TestItem,
	outcomes: Outcomes,
	alone: Set<string>
): void {
	item.changes = item.changes.filter(({ id, isShared }) => {
		const key = outcomeKey(item.file, id);
		const outcome = outcomes.get(key);
		if (outcome === undefined || mustRetry(key, outcome, alone))
			return true;
		item.tried += 1;
		if (outcome.kind !== "ran") return false;
		const { failed, passed } = outcome;
		const isTelling = !isShared || passed.length > 0;
		if (isTelling && failed.some((name) => isOf(item.block, name)))
			item.state = "proven";
		return false;
	});
	if (item.state === "open" && item.changes.length === 0)
		item.state = "unproven";
}

function settleCode(
	item: CodeItem,
	outcomes: Outcomes,
	alone: Set<string>
): void {
	const [file] = item.files;
	const key = outcomeKey(file, item.id);
	const outcome = outcomes.get(key);
	if (outcome === undefined || mustRetry(key, outcome, alone)) return;
	if (outcome.kind === "unusable") item.state = "unknown";
	else if (outcome.kind === "hung" || outcome.failed.length > 0)
		item.state = "noticed";
	else if (
		!alone.has(key) &&
		outcome.passed.length === FIRST_TESTS &&
		item.passed.length === 0
	)
		item.passed = outcome.passed;
	else finishFile(item, alone);
}
