/**
 * Whether a test notices the code a branch adds or changes: small changes to
 * the touched lines, each of which should make a test fail that names the
 * module.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { err, ok, type Result } from "neverthrow";

import { type BatchPlace, judgeInStages } from "./batch.ts";
import { isExemptLine } from "./changedTests.ts";
import { planOf, ROOT, testSources, usesOurRunner } from "./checkout.ts";
import { type Mutant, testStages, verdictOf } from "./mutants.ts";
import type { Finding } from "./testCheck.ts";

const CODE_PATH = /^((?:apps|packages)\/[^/]+)\/(.+\.tsx?)$/;
const NOT_CODE = /\.(?:test|test-d|testing|demo|d|config)\.tsx?$/;
/** Wording that no test pins is not a gap worth a warning. */
const IGNORED_OPERATORS = new Set(["string-literal"]);
const CHANGES_PER_FILE = 60;
/** Test files after the module's own; a widely used module has dozens. */
const OTHER_TEST_FILES = 12;
const EXCERPT_LENGTH = 60;

export type ChangedCodeFile = {
	workspace: string;
	/** From the workspace package. */
	file: string;
	stages: string[][];
	mutants: Mutant[];
};

async function changedCodeOf(
	workspace: string,
	touched: ReadonlyMap<string, ReadonlySet<number>>
): Promise<Result<ChangedCodeFile[], Error>> {
	const plan = await planOf(workspace, [...touched.keys()]);
	if (plan.isErr()) return err(plan.error);
	const tests = await testSources(workspace);
	if (tests.isErr()) return err(tests.error);
	return ok(
		[...touched].flatMap(([file, lines]) => {
			const source = readFileSync(
				path.join(ROOT, workspace, file),
				"utf8"
			).split("\n");
			const mutants = plan.value
				.filter(
					(mutant) =>
						mutant.file === file &&
						lines.has(mutant.line) &&
						!IGNORED_OPERATORS.has(mutant.operator) &&
						!isExemptLine(source, mutant.line)
				)
				.slice(0, CHANGES_PER_FILE);
			if (mutants.length === 0) return [];
			const stages = testStages(file, tests.value).map((stage, index) =>
				index === 0 ? stage : stage.slice(0, OTHER_TEST_FILES)
			);
			return [{ workspace, file, stages, mutants }];
		})
	);
}

/** The code files the diff touched, each with the changes to try. */
export async function changedCodeFiles(
	touched: ReadonlyMap<string, ReadonlySet<number>>
): Promise<Result<ChangedCodeFile[], Error>> {
	const byWorkspace = new Map<string, Map<string, ReadonlySet<number>>>();
	for (const [name, lines] of touched) {
		const match = CODE_PATH.exec(name);
		if (match === null || NOT_CODE.test(name) || lines.size === 0) continue;
		const [, workspace, file] = match;
		if (!usesOurRunner(workspace)) continue;
		const files =
			byWorkspace.get(workspace) ??
			new Map<string, ReadonlySet<number>>();
		byWorkspace.set(workspace, files.set(file, lines));
	}
	const found: ChangedCodeFile[] = [];
	for (const [workspace, files] of byWorkspace) {
		const changed = await changedCodeOf(workspace, files);
		if (changed.isErr()) return changed;
		found.push(...changed.value);
	}
	return ok(found);
}

/** The first line of what a change replaces, and what it puts there. */
export function describeChange(source: Buffer, mutant: Mutant): string {
	const [excerpt = ""] = source
		.subarray(...mutant.span)
		.toString()
		.trim()
		.split("\n");
	const to = mutant.change.to === "" ? "nothing" : `\`${mutant.change.to}\``;
	return `\`${excerpt.slice(0, EXCERPT_LENGTH)}\` to ${to}`;
}

/** One finding for each touched line that no test noticed a change on. */
export async function checkCode(
	place: BatchPlace,
	changed: ChangedCodeFile
): Promise<Finding[]> {
	const { workspace, file, stages, mutants } = changed;
	const name = `${workspace}/${file}`;
	if (stages.length === 0) {
		console.log(`${name}: no test names it`);
		return [
			{
				file: name,
				line: mutants[0].line,
				message: "No test names this file.",
			},
		];
	}
	const judged = await judgeInStages(place, stages, mutants);
	const missed = judged
		.filter(({ outcome }) => verdictOf(outcome) === "survived")
		.map(({ mutant }) => mutant);
	console.log(
		`${name}: ${mutants.length - missed.length} of ${mutants.length} changes to touched lines noticed`
	);
	const source = readFileSync(path.join(ROOT, workspace, file));
	const byLine = Map.groupBy(missed, (mutant) => mutant.line);
	return [...byLine]
		.toSorted(([left], [right]) => left - right)
		.map(([line, [mutant]]) => ({
			file: name,
			line,
			message: `No test notices a change from ${describeChange(source, mutant)}.`,
		}));
}
