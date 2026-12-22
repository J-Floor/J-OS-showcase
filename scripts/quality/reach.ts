/**
 * Which test files reach which change. Every module of a package gets its
 * switches at once, all off, and each test file runs one time: a switch the
 * code asks marks its change as reached. Unlike the names in a test, this also
 * sees code that a test uses through other code.
 */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { err, ok, type Result } from "neverthrow";

import { runTests } from "./checkout.ts";
import type { Mutant, TestReport } from "./mutants.ts";
import { switched } from "./switching.ts";

const REACH_LIMIT_MILLISECONDS = 7_200_000;
const TEST_EXTENSION = /\.test(\.tsx?)$/;
const COPY_MARK = ".zzreach";
const MESSAGE = /@@reach:([0-9a-f,]*)@@/;
/** Runs last, and fails on purpose: its message is the way out of the test's
 *  environment, which may have no file system. */
const REACH_TEST = `
import { test as __reachTest } from "vitest";
__reachTest("${COPY_MARK}", () => {
	throw new Error("@@reach:" + [...(globalThis.__reached ?? [])].join(",") + "@@");
});
`;

/** Test files by the id of a change they reach. */
export type Reach = {
	filesOf: Map<string, string[]>;
	/** Files whose tests fail with the switches in; what they reach is unknown. */
	unknown: string[];
};

/** What was measured, and the changes that had a switch to measure with. */
export type MeasuredReach = Reach & { switchedIds: Set<string> };

type FileReport = TestReport["testResults"][number];

/** The changes one test file reached, or none when its own tests failed. */
function idsOf(file: FileReport): string[] | undefined {
	const failed = file.assertionResults.filter(
		(test) => test.status === "failed"
	);
	const [last] = failed;
	if (failed.length !== 1) return undefined;
	const list = MESSAGE.exec(last.failureMessages.join("\n"))?.[1];
	return list?.split(",").filter((id) => id !== "");
}

/** Reads a report of the copies: `files` are the test files they are of. */
export function reachIn(report: TestReport, files: readonly string[]): Reach {
	const filesOf = new Map<string, string[]>();
	const unknown: string[] = [];
	const byName = new Map(
		report.testResults.map((file) => [
			file.name.replace(COPY_MARK, ""),
			file,
		])
	);
	const names = [...byName.keys()];
	for (const file of files) {
		const name = names.find((entry) => entry.endsWith(`/${file}`));
		const found = name === undefined ? undefined : byName.get(name);
		const ids = found === undefined ? undefined : idsOf(found);
		if (ids === undefined) unknown.push(file);
		const reached = ids ?? [];
		for (const id of reached) {
			const reaching = filesOf.get(id);
			if (reaching === undefined) filesOf.set(id, [file]);
			else reaching.push(file);
		}
	}
	return { filesOf, unknown };
}

/** Measures it in a checkout, which is left as it was. */
export async function measureReach(
	place: { checkout: string; workspace: string; jobs: number },
	files: readonly string[],
	mutants: readonly Mutant[]
): Promise<Result<MeasuredReach, Error>> {
	const root = path.join(place.checkout, place.workspace);
	const originals = new Map<string, Buffer>();
	const switchedIds = new Set<string>();
	const copies = files.map((file) =>
		file.replace(TEST_EXTENSION, `${COPY_MARK}.test$1`)
	);
	const byModule = Map.groupBy(mutants, (one) => one.file);
	for (const [module, own] of byModule) {
		const source = readFileSync(path.join(root, module));
		originals.set(module, source);
		const { source: withSwitches, inside } = switched(module, source, own);
		for (const mutant of inside) switchedIds.add(mutant.mutant_id);
		writeFileSync(path.join(root, module), withSwitches);
	}
	for (const [index, copy] of copies.entries())
		writeFileSync(
			path.join(root, copy),
			readFileSync(path.join(root, files[index]), "utf8") + REACH_TEST
		);
	const { report } = await runTests(place.checkout, copies, {
		workspace: place.workspace,
		isBailing: false,
		limit: REACH_LIMIT_MILLISECONDS,
		jobs: place.jobs,
	});
	for (const [module, source] of originals)
		writeFileSync(path.join(root, module), source);
	for (const copy of copies) rmSync(path.join(root, copy));
	return report === undefined
		? err(
				new Error(
					`${place.workspace}: measuring what tests reach failed`
				)
			)
		: ok({ ...reachIn(report, files), switchedIds });
}

/** Further test files per change; code that every page uses has hundreds. */
const OTHER_FILES = 15;
const FILES_PER_STAGE = 5;

/**
 * The stages for one change: its module's own tests that reach it, then the
 * quickest others, a few at a time. Empty when no test reaches it.
 */
export function stagesFor(
	files: readonly string[],
	own: ReadonlySet<string>,
	durations: ReadonlyMap<string, number>
): string[][] {
	const first = files.filter((file) => own.has(file));
	const others = files
		.filter((file) => !own.has(file))
		.toSorted(
			(left, right) =>
				(durations.get(left) ?? 0) - (durations.get(right) ?? 0)
		)
		.slice(0, OTHER_FILES);
	const later = Array.from(
		{ length: Math.ceil(others.length / FILES_PER_STAGE) },
		(_, index) =>
			others.slice(index * FILES_PER_STAGE, (index + 1) * FILES_PER_STAGE)
	);
	return [first, ...later].filter((stage) => stage.length > 0);
}
