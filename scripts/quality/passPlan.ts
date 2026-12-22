/**
 * The work of a full pass in one package: which changes to make, and which
 * tests to run on each. The tests run unchanged first (a red file cannot
 * judge), then once more to measure which changes each file reaches.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { err, ok, type Result } from "neverthrow";

import { chunked } from "../../apps/web/src/lib/chunks.ts";

import { interleaved } from "./batch.ts";
import { planOf, runTests, testSources } from "./checkout.ts";
import {
	isOwnTest,
	type Mutant,
	type TestReport,
	type TestSource,
	testStages,
} from "./mutants.ts";
import type { OwnTest } from "./passReport.ts";
import { measureReach, stagesFor } from "./reach.ts";

const CHANGES_PER_TASK = 30;
const BASELINE_LIMIT_MILLISECONDS = 3_600_000;
const COPY_MARK = /\.zz[0-9a-f]+(?=\.test\.)/;

type Baseline = {
	durations: Map<string, number>;
	/** The green test files and the full names of their passing tests. */
	tests: Map<string, string[]>;
};

export type Task = {
	workspace: string;
	/** Empty when no test reaches the changes. */
	stages: string[][];
	mutants: Mutant[];
	durations: ReadonlyMap<string, number>;
};

export type Plan = { tasks: Task[]; ownTests: OwnTest[] };

/** What was measured in one package, as kept on disk for the next start. */
type Measured = {
	durations: [string, number][];
	tests: [string, string[]][];
	filesOf: [string, string[]][];
	unknown: string[];
	switchedIds: string[];
};

export type PassOptions = { workers: number; paths: string[]; folder: string };

/** A test file's path from its package, whichever checkout and copy it ran in. */
export function relativeName(name: string, workspace: string): string {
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

/** The measurement of one package, from disk when an earlier start made it. */
async function measured(
	place: { checkout: string; workspace: string },
	files: string[],
	mutants: readonly Mutant[],
	options: PassOptions
): Promise<Result<Measured, Error>> {
	const { checkout, workspace } = place;
	const scope = [workspace, ...options.paths].join("+").replaceAll("/", "-");
	const store = path.join(options.folder, `reach-${scope}.json`);
	if (existsSync(store))
		return ok(JSON.parse(readFileSync(store, "utf8")) as Measured);
	const baseline = await measure(checkout, workspace, files, options.workers);
	if (baseline.isErr()) return err(baseline.error);
	const { durations, tests } = baseline.value;
	console.log(`${workspace}: measuring which code each test file reaches`);
	const reach = await measureReach(
		{ checkout, workspace, jobs: options.workers },
		[...tests.keys()],
		mutants
	);
	if (reach.isErr()) return err(reach.error);
	const { filesOf, unknown, switchedIds } = reach.value;
	console.log(
		`${workspace}: ${filesOf.size} of ${switchedIds.size} changes reached; ${unknown.length} test files could not be measured and go by name`
	);
	const result: Measured = {
		durations: [...durations],
		tests: [...tests],
		filesOf: [...filesOf],
		unknown,
		switchedIds: [...switchedIds],
	};
	writeFileSync(store, JSON.stringify(result));
	return ok(result);
}

/** The test files for one change: those measured to reach it, and those that
 *  could not be measured but name its module. */
function filesFor(
	mutant: Mutant,
	named: readonly string[],
	reach: {
		filesOf: Map<string, string[]>;
		unknown: Set<string>;
		switchedIds: Set<string>;
	}
): string[] {
	if (!reach.switchedIds.has(mutant.mutant_id)) return [...named];
	return [
		...(reach.filesOf.get(mutant.mutant_id) ?? []),
		...named.filter((file) => reach.unknown.has(file)),
	];
}

/** The changes to one module, those with the same stages together. */
function tasksOf(
	workspace: string,
	mutants: readonly Mutant[],
	stagesOf: (mutant: Mutant) => string[][],
	durations: ReadonlyMap<string, number>
): Task[] {
	const groups = Map.groupBy(mutants, (mutant) =>
		JSON.stringify(stagesOf(mutant))
	);
	return [...groups].flatMap(([key, group]) =>
		chunked(group, CHANGES_PER_TASK).map((batch) => ({
			workspace,
			stages: JSON.parse(key) as string[][],
			mutants: batch,
			durations,
		}))
	);
}

/** The test files to measure. A pass over a few paths takes only those that
 *  name its modules, to stay short. */
function filesToMeasure(
	modules: readonly string[],
	sources: readonly TestSource[],
	options: PassOptions
): string[] {
	if (options.paths.length === 0) return sources.map(({ file }) => file);
	return [
		...new Set(
			modules.flatMap((module) => testStages(module, sources).flat())
		),
	];
}

/** The tasks of one package, without the changes in `done`. */
export async function planWorkspace(
	place: { checkout: string; workspace: string },
	options: PassOptions,
	done: ReadonlySet<string>
): Promise<Result<Plan, Error>> {
	const { workspace } = place;
	const plan = await planOf(workspace, []);
	if (plan.isErr()) return err(plan.error);
	const sources = await testSources(workspace);
	if (sources.isErr()) return err(sources.error);
	const mutants = plan.value.filter(
		(mutant) =>
			options.paths.length === 0 ||
			options.paths.some((entry) =>
				`${workspace}/${mutant.file}`.startsWith(entry)
			)
	);
	const byModule = Map.groupBy(mutants, (mutant) => mutant.file);
	const files = filesToMeasure([...byModule.keys()], sources.value, options);
	if (files.length === 0)
		return ok({
			tasks: tasksOf(workspace, mutants, () => [], new Map()),
			ownTests: [],
		});
	const kept = await measured(place, files, mutants, options);
	if (kept.isErr()) return err(kept.error);
	const tests = new Map(kept.value.tests);
	const durations = new Map(kept.value.durations);
	const reach = {
		filesOf: new Map(kept.value.filesOf),
		unknown: new Set(kept.value.unknown),
		switchedIds: new Set(kept.value.switchedIds),
	};
	const ownTests: OwnTest[] = [];
	const perModule = [...byModule].map(([module, all]) => {
		const own = new Set(
			[...tests.keys()].filter((file) => isOwnTest(module, file))
		);
		const named = testStages(module, sources.value)
			.flat()
			.filter((file) => tests.has(file));
		for (const file of own) {
			const names = tests.get(file) ?? [];
			for (const name of names)
				ownTests.push({ name: `${file} > ${name}`, workspace, module });
		}
		return tasksOf(
			workspace,
			all.filter((one) => !done.has(`${workspace} ${one.mutant_id}`)),
			(mutant) =>
				stagesFor(filesFor(mutant, named, reach), own, durations),
			durations
		);
	});
	return ok({ tasks: interleaved(perModule), ownTests });
}
