/**
 * The pure part of the changed-test check: which tests a diff touched, which
 * modules a test file names, which changes to try first, and what a run proves.
 */
import path from "node:path";

import type { Mutant, TestReport } from "./mutants.ts";

const HUNK = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/;
const FILE_HEADER = "+++ b/";
const TEST_CALL = /^\s*(?:it|test)\b(?!\.skip)/;
const TITLE = /(["'`])((?:\\.|(?!\1)[^\\])+)\1/;
const TITLE_HOLE = /\$\{[^}]*\}|%[a-z%]|\$[\w.]+/g;
const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/g;
const RELATIVE_IMPORT = /["'](\.{1,2}\/[^"']+\.tsx?)["']/g;
const API_CALL = /\b(?:api|internal)((?:\.\w+)+)/g;
const EXEMPTION = /\/\/ no-mutant: \S/;
const CLOSING = /^[})\]].*\);$/;
const EXPORT = /^export (?:async )?(?:const|function|class) (\w+)/;
const NOT_APP_CODE =
	/\.(?:test|testing|demo)\.|(?:^|\/)(?:test|test-stubs|_generated)\//;

export type TestBlock = {
	/** The title as written, with its holes (`%s`, `$name`) as in the source. */
	title: string;
	firstLine: number;
	lastLine: number;
	source: string;
	/** Whether a `// no-mutant: <reason>` comment sits in it or right above it. */
	isExempt: boolean;
};

/** The added or changed lines of each file in a `git diff --unified=0`. */
export function changedLines(diff: string): Map<string, Set<number>> {
	const files = new Map<string, Set<number>>();
	let lines = new Set<number>();
	for (const line of diff.split("\n")) {
		if (line.startsWith(FILE_HEADER)) {
			lines = new Set();
			files.set(line.slice(FILE_HEADER.length), lines);
			continue;
		}
		const hunk = HUNK.exec(line);
		if (hunk === null) continue;
		const start = Number(hunk[1]);
		const length = Number(hunk.at(2) ?? "1");
		for (let offset = 0; offset < length; offset += 1)
			lines.add(start + offset);
	}
	return files;
}

/** The line after a test's closing one: the first at its own indent that ends
 *  the call. Without one, the test runs to `limit`. */
function endOf(lines: readonly string[], start: number, limit: number): number {
	const first = lines[start] ?? "";
	if (first.endsWith(");")) return start + 1;
	const indent = first.slice(0, first.length - first.trimStart().length);
	for (let index = start + 1; index < limit; index += 1) {
		const line = lines[index] ?? "";
		const isClosing =
			line.startsWith(indent) && CLOSING.test(line.slice(indent.length));
		if (isClosing) return index + 1;
	}
	return limit;
}

/** Each test of a file, from its first line to its closing one. */
export function testBlocks(source: string): TestBlock[] {
	const lines = source.split("\n");
	const starts = lines.flatMap((line, index) =>
		TEST_CALL.test(line) ? [index] : []
	);
	return starts.flatMap((start, order) => {
		const end = endOf(lines, start, starts[order + 1] ?? lines.length);
		const text = lines.slice(start, end).join("\n");
		const title = TITLE.exec(text)?.[2];
		if (title === undefined) return [];
		const above = lines[start - 1] ?? "";
		return [
			{
				title,
				firstLine: start + 1,
				lastLine: end,
				source: text,
				isExempt: EXEMPTION.test(above) || EXEMPTION.test(text),
			},
		];
	});
}

/** The tests of a file that a diff added or changed. */
export function changedBlocks(
	source: string,
	lines: ReadonlySet<number>
): TestBlock[] {
	return testBlocks(source).filter((block) =>
		[...lines].some(
			(line) => line >= block.firstLine && line <= block.lastLine
		)
	);
}

/** Whether a reported title comes from this test, its holes filled in. */
export function isTitled(block: TestBlock, reported: string): boolean {
	const pattern = block.title
		.replaceAll(/\\(.)/g, "$1")
		.split(TITLE_HOLE)
		.map((part) => part.replaceAll(REGEX_SPECIAL, String.raw`\$&`))
		.join("[^]*");
	return new RegExp(`^${pattern}$`).test(reported);
}

/** The app modules a test file names, by import or through Convex's `api`,
 *  as paths from the package. Its own module comes first. */
export function namedModules(
	file: string,
	source: string,
	isFile: (candidate: string) => boolean
): string[] {
	const imported = [...source.matchAll(RELATIVE_IMPORT)].map((match) =>
		path.posix.join(path.posix.dirname(file), match[1])
	);
	const called = [...source.matchAll(API_CALL)].flatMap((match) => {
		const parts = match[1].split(".").filter(Boolean);
		return parts.map(
			(_, index) => `convex/${parts.slice(0, index + 1).join("/")}.ts`
		);
	});
	const own = file.replace(/\.test(?=\.tsx?$)/, "");
	const candidates = [
		own,
		own.replace(/\.ts$/, ".tsx"),
		...imported,
		...called,
	];
	return [...new Set(candidates)].filter(
		(candidate) => !NOT_APP_CODE.test(candidate) && isFile(candidate)
	);
}

/** The export that holds a line: the last one declared at or above it. */
function exportAt(lines: readonly string[], line: number): string | undefined {
	for (let index = line - 1; index >= 0; index -= 1) {
		const name = EXPORT.exec(lines[index] ?? "")?.[1];
		if (name !== undefined) return name;
	}
	return undefined;
}

/**
 * Orders the changes to one module by how likely the changed tests see them:
 * first in code the diff touched, then in an export the tests name, then the
 * rest. Within a rank the given order stays, so the same diff always tries the
 * same changes.
 */
export function ranked(
	mutants: readonly Mutant[],
	moduleSource: string,
	touched: ReadonlySet<number>,
	tests: string
): Mutant[] {
	const lines = moduleSource.split("\n");
	const words = new Set(tests.match(/\w+/g));
	const inTouchedCode = mutants.filter((mutant) => touched.has(mutant.line));
	const inNamedExport = mutants.filter((mutant) =>
		words.has(exportAt(lines, mutant.line) ?? "")
	);
	return [...new Set([...inTouchedCode, ...inNamedExport, ...mutants])];
}

/**
 * The titles a change made fail, or none when it failed every test of a file
 * that has several: that change breaks the module as a whole (a component that
 * renders nothing), so failing on it proves nothing about one test.
 */
export function provenTitles(report: TestReport | undefined): string[] {
	const tests = (report?.testResults ?? [])
		.flatMap((file) => file.assertionResults)
		.filter((test) => test.status === "passed" || test.status === "failed");
	const failed = tests.filter((test) => test.status === "failed");
	if (tests.length > 1 && failed.length === tests.length) return [];
	return failed.map((test) => test.title);
}
