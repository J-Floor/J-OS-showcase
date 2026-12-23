/**
 * What a branch touches: the changed lines of the code and the test files in
 * each workspace package that turbo-test tests.
 */
import type { Result } from "neverthrow";

import { changedLines } from "./changedTests.ts";
import { output, ROOT, usesOurRunner } from "./checkout.ts";

const FILE_PATH = /^((?:apps|packages)\/[^/]+)\/(.+\.tsx?)$/;
const TEST_FILE = /\.test\.tsx?$/;
const NOT_CODE = /\.(?:test|test-d|testing|demo|d|config)\.tsx?$/;

type Lines = ReadonlyMap<string, ReadonlySet<number>>;

/** What a branch touches in one workspace package, by path in the package. */
export type Touched = { workspace: string; code: Lines; tests: Lines };

function touchedIn(diff: string): Touched[] {
	const byWorkspace = new Map<
		string,
		{ code: Map<string, Set<number>>; tests: Map<string, Set<number>> }
	>();
	for (const [name, lines] of changedLines(diff)) {
		const match = FILE_PATH.exec(name);
		if (match === null || lines.size === 0) continue;
		const [, workspace, file] = match;
		if (!usesOurRunner(workspace)) continue;
		const known = byWorkspace.get(workspace) ?? {
			code: new Map<string, Set<number>>(),
			tests: new Map<string, Set<number>>(),
		};
		byWorkspace.set(workspace, known);
		if (TEST_FILE.test(file)) known.tests.set(file, lines);
		else if (!NOT_CODE.test(file)) known.code.set(file, lines);
	}
	return [...byWorkspace].map(([workspace, touched]) => ({
		workspace,
		...touched,
	}));
}

/** The changes since the branch left `base`. */
export async function touchedSince(
	base: string
): Promise<Result<Touched[], Error>> {
	const diff = await output(
		"git",
		[
			"diff",
			"--unified=0",
			"--no-color",
			"--no-ext-diff",
			`${base}...HEAD`,
		],
		ROOT
	);
	return diff.map((text) => touchedIn(text));
}
