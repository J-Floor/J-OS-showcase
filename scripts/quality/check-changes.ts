/**
 * Checks what a branch changes with small changes of its own: each new or
 * edited test must fail on one, and each touched line of code must have a test
 * that fails on one.
 *
 * Usage: bun scripts/quality/check-changes.ts [--base=<ref>] [--minutes=<n>]
 *   [--units=<directory>] [--strict]
 * It reads the last commit. Which test files run a line comes from the
 * coverage that the test runs wrote (`--units`, else the packages' own
 * `.turbo-test/run`); without any, from the names in the tests. It reports, as
 * GitHub warnings in CI, and fails only with --strict. A test or a line that
 * cannot pass says so on the line above it: `// no-mutant: <reason>`.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";

import { err, ok, type Result } from "neverthrow";

import { guarded, withTemporaryDirectory } from "../result.ts";

import {
	changedBlocks,
	isExemptLine,
	namedModules,
	type TestBlock,
} from "./changedTests.ts";
import { addCheckouts, output, planOf, ROOT, testSources } from "./checkout.ts";
import { type Coverage, readCoverage } from "./coverage.ts";
import { type JobPlace, measure, type Measured, runJobs } from "./jobs.ts";
import {
	describeChange,
	isOwnTest,
	type Mutant,
	testStages,
} from "./mutants.ts";
import {
	changesFor,
	type CodeItem,
	type Item,
	filesToMeasure,
	nextJobs,
	settle,
	type TestItem,
} from "./rounds.ts";
import { switched } from "./switching.ts";
import { type Touched, touchedSince } from "./touched.ts";

const BASE_FLAG = "--base=";
const MINUTES_FLAG = "--minutes=";
const UNITS_FLAG = "--units=";
const STRICT_FLAG = "--strict";
const DEFAULT_BASE = "origin/main";
/** Every pull request waits for this check, and it only warns. */
const DEFAULT_MINUTES = 3;
const MILLISECONDS_PER_MINUTE = 60_000;
/** Wording that no test pins is not a gap worth a warning. */
const IGNORED_OPERATORS = new Set(["string-literal"]);
/** A turned condition says more than a lost value; the rest comes after. */
const TELLING_OPERATORS = [
	"negate-condition",
	"relational-operator",
	"logical-operator",
	"unary-operator",
	"removed-call",
	"call-expression",
	"arithmetic-operator",
	"boolean-literal",
];
/** Enough for a small package to load a test file and try its changes. */
const LEAST_MILLISECONDS = 40_000;
const SHORT_ID_BASE = 36;

type Finding = { file: string; line: number; message: string };

function readSource(workspace: string, file: string): string {
	return readFileSync(path.join(ROOT, workspace, file), "utf8");
}

function changedTestsOf({
	workspace,
	tests,
}: Touched): Map<string, TestBlock[]> {
	return new Map(
		[...tests]
			.map(([file, lines]): [string, TestBlock[]] => [
				file,
				changedBlocks(readSource(workspace, file), lines).filter(
					(block) => !block.isExempt
				),
			])
			.filter(([, blocks]) => blocks.length > 0)
	);
}

/** Writes every module with its changes into the checkout, switched off, and
 *  returns the changes that are in, under short ids. */
function writeSwitches(
	place: JobPlace,
	mutants: readonly Mutant[]
): Map<string, Mutant> {
	const written = new Map<string, Mutant>();
	const short = mutants.map((mutant, index) => ({
		...mutant,
		mutant_id: index.toString(SHORT_ID_BASE),
	}));
	const byModule = Map.groupBy(short, (mutant) => mutant.file);
	for (const [module, own] of byModule) {
		const file = path.join(place.checkout, place.workspace, module);
		const { source, inside } = switched(module, readFileSync(file), own);
		writeFileSync(file, source);
		for (const mutant of inside) written.set(mutant.mutant_id, mutant);
	}
	return written;
}

/** The most telling change of each line that a branch touches: when a test
 *  notices it, a test guards the line. */
function touchedChanges(
	{ workspace, code }: Touched,
	written: ReadonlyMap<string, Mutant>
): Mutant[] {
	return [...code].flatMap(([file, lines]) => {
		const source = readSource(workspace, file).split("\n");
		const own = [...written.values()].filter(
			(mutant) =>
				mutant.file === file &&
				lines.has(mutant.line) &&
				!IGNORED_OPERATORS.has(mutant.operator) &&
				!isExemptLine(source, mutant.line)
		);
		const byLine = Map.groupBy(own, (mutant) => mutant.line);
		return [...byLine.values()].map((all) => mostTelling(all));
	});
}

function mostTelling(mutants: readonly Mutant[]): Mutant {
	const order = TELLING_OPERATORS.flatMap((operator) =>
		mutants.filter((mutant) => mutant.operator === operator)
	);
	return order[0] ?? mutants[0];
}

/** One item per change to a touched line, with the test files that run it: the
 *  module's own first, then the quickest. */
async function codeItems(
	touched: Touched,
	written: ReadonlyMap<string, Mutant>,
	coverage: Coverage,
	costs: ReadonlyMap<string, number>
): Promise<Result<CodeItem[], Error>> {
	const { workspace } = touched;
	const tests = await testSources(workspace);
	if (tests.isErr()) return err(tests.error);
	const known = new Set(tests.value.map(({ file }) => file));
	return ok(
		touchedChanges(touched, written).map((mutant) => {
			const covering = coverage
				.filesFor(`${workspace}/${mutant.file}`, mutant)
				?.map((file) => file.slice(workspace.length + 1));
			const files = (
				covering ?? testStages(mutant.file, tests.value).flat()
			).filter((file) => known.has(file));
			const quickest = [...new Set(files)].toSorted(
				(left, right) =>
					(costs.get(left) ?? 0) - (costs.get(right) ?? 0)
			);
			const own = quickest.filter((file) => isOwnTest(mutant.file, file));
			const all = [...new Set([...own, ...quickest])];
			return {
				kind: "code",
				id: mutant.mutant_id,
				files: all,
				passed: [],
				confirmIn: all[0],
				state: files.length === 0 ? "missed" : "open",
			};
		})
	);
}

/** Runs round after round until everything is settled or the time is up. */
async function runRounds(
	place: JobPlace,
	items: readonly Item[],
	measured: Map<string, Measured>,
	deadline: number
): Promise<void> {
	const alone = new Set<string>();
	const unmeasured = new Set<string>();
	for (let round = 0; Date.now() < deadline; round += 1) {
		const files = filesToMeasure(items, measured).filter(
			(file) => !unmeasured.has(file)
		);
		const found = await measure(place, files, deadline - Date.now());
		for (const file of files) {
			const one = found.get(file);
			if (one === undefined) unmeasured.add(file);
			else measured.set(file, one);
		}
		dropFiles(items, unmeasured);
		const jobs = nextJobs(items, round, {
			measured,
			alone,
			budget: (deadline - Date.now()) * place.jobs,
		});
		if (jobs.length === 0) return;
		const turns = jobs.flatMap((job) => ("turns" in job ? job.turns : []));
		console.log(
			`${place.workspace}: round ${round + 1}, ${files.length} test files measured, ${turns.length} changes in ${jobs.length} loads`
		);
		settle(items, await runJobs(place, jobs, deadline), alone);
	}
}

/** Takes the test files that the switches disturb off the open changes. */
function dropFiles(items: readonly Item[], files: ReadonlySet<string>): void {
	for (const item of items) {
		if (item.kind !== "code" || item.state !== "open") continue;
		item.files = item.files.filter((file) => !files.has(file));
		if (item.files.length === 0) item.state = "unknown";
	}
}

function testFinding(workspace: string, item: TestItem): Finding {
	return {
		file: `${workspace}/${item.file}`,
		line: item.block.firstLine,
		message:
			item.tried === 0
				? `"${item.block.title}" runs none of the modules it names.`
				: `"${item.block.title}" noticed none of ${item.tried} changes to the code it runs.`,
	};
}

/** One finding for each touched line with a change that no test noticed. */
function codeFindings(
	workspace: string,
	items: readonly CodeItem[],
	written: ReadonlyMap<string, Mutant>
): Finding[] {
	const missed = items
		.filter((item) => item.state === "missed")
		.map((item) => written.get(item.id))
		.filter((mutant) => mutant !== undefined);
	const byLine = Map.groupBy(
		missed,
		(mutant) => `${mutant.file}:${mutant.line}`
	);
	return [...byLine.values()].map(([mutant]) => ({
		file: `${workspace}/${mutant.file}`,
		line: mutant.line,
		message: `No test notices a change from ${describeChange(Buffer.from(readSource(workspace, mutant.file)), mutant)}.`,
	}));
}

async function checkWorkspace(
	touched: Touched,
	place: JobPlace,
	coverage: Coverage,
	deadline: number
): Promise<Result<Finding[], Error>> {
	const { workspace, code } = touched;
	const tests = changedTestsOf(touched);
	const named = [...tests.keys()].flatMap((file) =>
		namedModules(file, readSource(workspace, file), (candidate) =>
			existsSync(path.join(ROOT, workspace, candidate))
		)
	);
	const modules = [...new Set([...code.keys(), ...named])];
	if (modules.length === 0) return ok([]);
	const plan = await planOf(workspace, modules);
	if (plan.isErr()) return err(plan.error);
	const written = writeSwitches(place, plan.value);
	const costs = new Map(
		[...coverage.durations].map(([file, duration]) => [
			file.slice(workspace.length + 1),
			duration,
		])
	);
	const measured = await measure(
		place,
		[...tests.keys()],
		Math.max(MILLISECONDS_PER_MINUTE, deadline - Date.now())
	);
	const testItems = [...tests].flatMap(([file, blocks]): TestItem[] => {
		const one = measured.get(file);
		return blocks.map((block) => {
			const changes = one === undefined ? [] : changesFor(block, one);
			const state = changes.length === 0 ? "unproven" : "open";
			return { kind: "test", file, block, changes, state, tried: 0 };
		});
	});
	const lines = await codeItems(touched, written, coverage, costs);
	if (lines.isErr()) return err(lines.error);
	const items = [...testItems, ...lines.value];
	await runRounds(place, items, measured, deadline);
	const open = items.filter((item) => item.state === "open").length;
	const proven = testItems.filter((item) => item.state === "proven").length;
	const noticed = lines.value.filter(
		(item) => item.state === "noticed"
	).length;
	console.log(
		`${workspace}: ${proven} of ${testItems.length} changed tests proven, ${noticed} of ${lines.value.length} changes to touched lines noticed, ${open} not settled in time`
	);
	return ok([
		...testItems
			.filter((item) => item.state === "unproven")
			.map((item) => testFinding(workspace, item)),
		...codeFindings(workspace, lines.value, written),
	]);
}

/** How many lines a branch touches in a package. */
function sizeOf({ code, tests }: Touched): number {
	return [...code.values(), ...tests.values()].reduce(
		(sum, lines) => sum + lines.size,
		0
	);
}

async function checkAll(
	touched: readonly Touched[],
	directory: string,
	coverage: Coverage,
	minutes: number
): Promise<Result<Finding[], Error>> {
	const checkouts = await addCheckouts(directory, 1);
	if (checkouts.isErr()) return err(checkouts.error);
	const [checkout = directory] = checkouts.value;
	const end = Date.now() + minutes * MILLISECONDS_PER_MINUTE;
	const findings: Finding[] = [];
	let left = touched.reduce((sum, one) => sum + sizeOf(one), 0);
	// The small packages first: they need little, and the rest goes on.
	const bySize = touched.toSorted(
		(first, second) => sizeOf(first) - sizeOf(second)
	);
	for (const one of bySize) {
		// Each package gets a share of the time that is left, by its size.
		const share = Math.max(
			LEAST_MILLISECONDS,
			((end - Date.now()) * sizeOf(one)) / left
		);
		left -= sizeOf(one);
		const place = {
			checkout,
			workspace: one.workspace,
			jobs: availableParallelism(),
		};
		const checked = await checkWorkspace(
			one,
			place,
			coverage,
			Date.now() + share
		);
		if (checked.isErr()) return checked;
		findings.push(...checked.value);
	}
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

function flagOf(commandArguments: string[], flag: string): string | undefined {
	return commandArguments
		.find((entry) => entry.startsWith(flag))
		?.slice(flag.length);
}

/** The coverage of the code files that a branch touches. */
function coverageOf(
	touched: readonly Touched[],
	units: string | undefined
): Coverage {
	const modules = touched.flatMap(({ workspace, code }) =>
		[...code.keys()].map((file) => `${workspace}/${file}`)
	);
	return readCoverage(units, new Set(modules));
}

async function check(
	touched: readonly Touched[],
	coverage: Coverage,
	minutes: number
): Promise<Result<Finding[], Error>> {
	const findings = await withTemporaryDirectory("jos-changes-", (directory) =>
		guarded(() => checkAll(touched, directory, coverage, minutes))
	);
	// The directory is gone; this drops git's record of the worktrees in it.
	const pruned = await output("git", ["worktree", "prune"], ROOT);
	return findings.andThen((found) => pruned.map(() => found));
}

function minutesOf(commandArguments: string[]): Result<number, Error> {
	const minutes = Number(
		flagOf(commandArguments, MINUTES_FLAG) ?? DEFAULT_MINUTES
	);
	return minutes > 0
		? ok(minutes)
		: err(new Error(`${MINUTES_FLAG} needs a number`));
}

async function main(commandArguments: string[]): Promise<Result<void, Error>> {
	const minutes = minutesOf(commandArguments);
	if (minutes.isErr()) return err(minutes.error);
	const touched = await touchedSince(
		flagOf(commandArguments, BASE_FLAG) ?? DEFAULT_BASE
	);
	if (touched.isErr()) return err(touched.error);
	if (touched.value.length === 0) {
		console.log("changes: nothing to check");
		return ok();
	}
	const coverage = coverageOf(
		touched.value,
		flagOf(commandArguments, UNITS_FLAG)
	);
	const findings = await check(touched.value, coverage, minutes.value);
	if (findings.isErr()) return err(findings.error);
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
