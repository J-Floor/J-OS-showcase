import type { PassRun } from "./passed.ts";
/**
 * Reads what one test run left behind: the used-file lists that the runner's
 * `usedFilesPlugin` wrote (`JOS_USED_FILES_DIR`), or bun's JUnit report. Returns
 * the passes to record. A test file whose list cannot be read gets no pass. A run
 * whose transform failed on a file records its passes without lists.
 */
import { parseJsonOrUndefined, sha256 } from "./shared.ts";

export const RUNNER_OUTCOME_OK = 0;
const RUNNER_OUTCOME_FAILED = 1;

/** Written by the plugin when a file of the run could not be transformed. */
export const PARSE_FAILURE_FILE = "parse-failure.txt";

export type ReadFile = (name: string) => string | undefined;

/** The name of a test file's list in the run directory. */
export function usedFileName(testFile: string): string {
	return `${sha256(testFile)}.json`;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
	if (value === null || typeof value !== "object" || Array.isArray(value)) {
		return undefined;
	}
	return value as Record<string, unknown>;
}

function stringsOf(value: unknown): string[] | undefined {
	if (
		!Array.isArray(value) ||
		!value.every((item) => typeof item === "string")
	) {
		return undefined;
	}
	return [...new Set(value)].sort((left, right) => left.localeCompare(right));
}

/**
 * The repository files that one test file used, those of which a function ran, and those that an
 * `import()` asked for, or undefined
 * when its list is missing or damaged. A list without a valid `ran` has no functions listed: its
 * files are hashed whole.
 */
function listOf(
	readFile: ReadFile,
	testFile: string
): { used: string[]; ran: string[] | undefined; asked: string[] } | undefined {
	const text = readFile(usedFileName(testFile));
	if (text === undefined) return undefined;
	const record = asRecord(parseJsonOrUndefined(text));
	if (record === undefined || record.file !== testFile) return undefined;
	const used = stringsOf(record.used);
	const asked = stringsOf(record.asked);
	if (used === undefined || asked === undefined) return undefined;
	return { used, ran: stringsOf(record.ran), asked };
}

/**
 * The passes among the candidates of a run, with the files that each test used. A file that ran
 * wrote its list, so one without a list is no pass. In a run whose transform failed on any file,
 * no list can be trusted: its passes are recorded without one.
 */
export function passesOfUsedFiles(
	readFile: ReadFile,
	candidates: readonly string[]
): PassRun[] {
	const hasParseFailure = readFile(PARSE_FAILURE_FILE) !== undefined;
	if (hasParseFailure) {
		return candidates.map((testFile) => ({
			testFile,
			ranFiles: undefined,
			ranFunctions: undefined,
		}));
	}
	const lists = candidates.flatMap((testFile) => {
		const list = listOf(readFile, testFile);
		return list === undefined ? [] : [{ testFile, ...list }];
	});
	const seenFiles = new Set(lists.flatMap((list) => list.used));
	return lists.map((list) => ({
		testFile: list.testFile,
		ranFiles: [...new Set([...list.used, ...list.asked])].sort(),
		ranFunctions: list.ran,
		seenFiles,
	}));
}

const SUMMARY_LABEL = "Test Files";
const FAILED_LABEL = "FAIL ";
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

/** The counts of the line `Test Files  1 failed | 2 passed (3)`, or undefined when there is no such line. */
function fileCountsOf(
	lines: readonly string[]
): { failed: number; total: number } | undefined {
	const summary = lines.find((line) => line.startsWith(SUMMARY_LABEL));
	// "Test", "Files", "1", "failed", "|", "2", "passed", "(3)"
	const words = summary?.split(" ").filter((word) => word !== "") ?? [];
	const failedAt = words.indexOf("failed");
	const failed = failedAt === -1 ? 0 : Number(words[failedAt - 1]);
	const total = Number(words.at(-1)?.replace(/^\(/, "").replace(/\)$/, ""));
	return Number.isInteger(failed) && Number.isInteger(total)
		? { failed, total }
		: undefined;
}

/** The lines of a run's output, without colours and outer spaces. */
function linesOf(output: string): string[] {
	return Bun.stripANSI(output)
		.split("\n")
		.map((line) => line.trim());
}

/** How many test files the runner says that it ran, or undefined when it does not say. */
export function ranFileCountOf(output: string): number | undefined {
	return fileCountsOf(linesOf(output))?.total;
}

/** The test files that the lines `FAIL  <file> > <test>` name. */
function failedFilesOf(lines: readonly string[]): Set<string> {
	const named = lines
		.filter((line) => line.startsWith(FAILED_LABEL))
		.map((line) => line.slice(FAILED_LABEL.length).trim().split(" ")[0]);
	return new Set(named.filter((file) => TEST_FILE.test(file)));
}

/**
 * The files that passed in a run that failed, or none when the failure is not explained in
 * full: the summary must count as many failed files as the output names, and as many files as
 * the run was given, and no error may have come from outside a test. One failing test then does
 * not cost the passes of the others.
 */
export function passedFilesOfFailedRun(
	output: string,
	files: readonly string[]
): string[] {
	const lines = linesOf(output);
	const counts = fileCountsOf(lines);
	const hasStrayError = lines.some((line) => /unhandled/i.test(line));
	if (counts === undefined || hasStrayError) return [];
	const failed = failedFilesOf(lines);
	const isExplained =
		failed.size > 0 &&
		failed.size === counts.failed &&
		files.length === counts.total &&
		[...failed].every((file) => files.includes(file));
	return isExplained ? files.filter((file) => !failed.has(file)) : [];
}

function attributesOf(text: string): Record<string, string> {
	const attributes: Record<string, string> = {};
	for (const match of text.matchAll(
		/\b(name|file|tests|failures|errors)="([^"]*)"/g
	)) {
		attributes[match[1]] = match[2];
	}
	return attributes;
}

/** A file's suites in a JUnit report: one with its name, and none with a failure or an error. */
function isPassingSuite(mine: Record<string, string>[], file: string): boolean {
	const top = mine.find((suite) => suite.name === file);
	const tests = Number(top?.tests);
	// NaN, from a missing attribute, is not a pass.
	if (top === undefined || Number.isNaN(tests) || tests <= 0) return false;
	return !mine.some(
		(suite) => Number(suite.failures) > 0 || Number(suite.errors) > 0
	);
}

/**
 * Passes from bun's JUnit report (`--reporter=junit`), one suite per test file.
 * A report that is cut short, a file without a suite, or a suite with a
 * failure gives no pass for that file.
 */
export function passesOfBunReport(
	xml: string | undefined,
	status: number | null,
	candidates: readonly string[]
): PassRun[] {
	if (xml === undefined) return [];
	if (status !== RUNNER_OUTCOME_OK && status !== RUNNER_OUTCOME_FAILED) {
		return [];
	}
	if (!xml.trimEnd().endsWith("</testsuites>")) return [];
	const suites = [...xml.matchAll(/<testsuite\b([^>]*)>/g)].map((match) =>
		attributesOf(match[1])
	);
	return candidates
		.filter((file) =>
			isPassingSuite(
				suites.filter((suite) => suite.file === file),
				file
			)
		)
		.map((file) => ({
			testFile: file,
			// `bun test` lists nothing: the pass holds every module that the test could load.
			ranFiles: undefined,
			ranFunctions: undefined,
		}));
}
