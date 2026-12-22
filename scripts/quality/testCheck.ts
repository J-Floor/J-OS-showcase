/**
 * Whether each test a branch adds or changes can notice a change in our code:
 * it must fail on at least one small change to a module it names, while
 * another test of its file still passes. A test of the browser or of a
 * library fails on none.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { err, ok, type Result } from "neverthrow";

import { chunked } from "../../apps/web/src/lib/chunks.ts";

import { interleaved, judgeBatch } from "./batch.ts";
import {
	changedBlocks,
	isTitled,
	namedModules,
	ranked,
	type TestBlock,
} from "./changedTests.ts";
import { planOf, ROOT, runTests, usesOurRunner } from "./checkout.ts";
import { type Mutant, provenTests, verdictOf } from "./mutants.ts";

const TEST_PATH = /^((?:apps|packages)\/[^/]+)\/(.+\.test\.tsx?)$/;
/** A count, not a time, so that a slow machine tries the same changes. */
const CHANGES_PER_FILE = 60;
const CHANGES_PER_BATCH = 20;

export type ChangedTestFile = {
	workspace: string;
	/** From the workspace package. */
	file: string;
	blocks: TestBlock[];
	mutants: Mutant[];
};

export type Finding = { file: string; line: number; message: string };

/** The changes to try for one test file, the likeliest first. */
async function mutantsFor(
	workspace: string,
	file: string,
	blocks: TestBlock[],
	touched: Map<string, Set<number>>
): Promise<Result<Mutant[], Error>> {
	const directory = path.join(ROOT, workspace);
	const source = readFileSync(path.join(directory, file), "utf8");
	const modules = namedModules(file, source, (candidate) =>
		existsSync(path.join(directory, candidate))
	);
	if (modules.length === 0) return ok([]);
	const plan = await planOf(workspace, modules);
	if (plan.isErr()) return err(plan.error);
	const tests = blocks.map((block) => block.source).join("\n");
	const perModule = modules.map((module) =>
		ranked(
			plan.value.filter((mutant) => mutant.file === module),
			readFileSync(path.join(directory, module), "utf8"),
			touched.get(`${workspace}/${module}`) ?? new Set(),
			tests
		)
	);
	return ok(interleaved(perModule).slice(0, CHANGES_PER_FILE));
}

/** The test files the diff touched, each with the changes to try. */
export async function changedTestFiles(
	touched: Map<string, Set<number>>
): Promise<Result<ChangedTestFile[], Error>> {
	const files: ChangedTestFile[] = [];
	for (const [name, lines] of touched) {
		const match = TEST_PATH.exec(name);
		if (match === null || !usesOurRunner(match[1])) continue;
		const [, workspace, file] = match;
		const blocks = changedBlocks(
			readFileSync(path.join(ROOT, name), "utf8"),
			lines
		).filter((block) => !block.isExempt);
		if (blocks.length === 0) continue;
		const mutants = await mutantsFor(workspace, file, blocks, touched);
		if (mutants.isErr()) return err(mutants.error);
		files.push({ workspace, file, blocks, mutants: mutants.value });
	}
	return ok(files);
}

/** Tries changes on one file's modules until each of its tests is proven. */
export async function checkTests(
	checkout: string,
	changed: ChangedTestFile,
	deadline: number
): Promise<Finding[]> {
	const { workspace, file, mutants } = changed;
	const options = { workspace, isBailing: false };
	const name = `${workspace}/${file}`;
	const baseline = await runTests(checkout, [file], options);
	if (verdictOf(baseline) !== "survived")
		return [
			{
				file: name,
				line: 1,
				message: "The file is red before any change.",
			},
		];

	let unproven = changed.blocks;
	let tried = 0;
	const place = { checkout, workspace, isStoppingEarly: false };
	const modules = [...Map.groupBy(mutants, (mutant) => mutant.file).values()];
	const batches = interleaved(
		modules.map((ofModule) => chunked(ofModule, CHANGES_PER_BATCH))
	);
	for (const batch of batches) {
		if (unproven.length === 0 || Date.now() > deadline) break;
		const outcomes = await judgeBatch(place, [file], batch);
		tried += batch.length;
		const titles = outcomes.flatMap(({ outcome }) =>
			provenTests(outcome.report).map(({ test }) => test.title)
		);
		unproven = unproven.filter(
			(block) => !titles.some((title) => isTitled(block, title))
		);
	}
	console.log(
		`${name}: ${changed.blocks.length - unproven.length} of ${changed.blocks.length} changed tests proven, ${tried} changes tried`
	);
	return unproven.map((block) => ({
		file: name,
		line: block.firstLine,
		message:
			mutants.length === 0
				? `"${block.title}" names none of our modules.`
				: `"${block.title}" noticed none of ${tried} changes to the code it names.`,
	}));
}
