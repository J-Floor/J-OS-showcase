/**
 * Reads what one test run left behind: a runner run unit (`TURBO_JOS_RUN`) or
 * bun's JUnit report. Returns the passes to record. A run that cannot be
 * verified yields no passes, so a crash, a signal or a damaged file records nothing.
 */
import { err, ok, Result } from "neverthrow";

import type { PassRun } from "./passed.ts";
import { parseJsonOrUndefined, sha256 } from "./shared.ts";

export const RUNNER_OUTCOME_OK = 0;
const RUNNER_OUTCOME_FAILED = 1;
const PASSED = "passed";
const COVERAGE_PATH = /^coverage\/\d+\.json$/;
const ATTRIBUTE = /\b(name|file|tests|failures|errors)="([^"]*)"/g;

export type ReadFile = (name: string) => string | undefined;

type UnitEntry = {
	file: string;
	project: string;
	outcome: string;
	failed: boolean;
	ranFiles: string[] | undefined;
};

type RunUnit = { entries: UnitEntry[] };

type OpenFile = { file: string; project: string; failed: boolean };

type UnitState = {
	open: OpenFile | undefined;
	ends: UnitEntry[];
	/** Source paths that ran, keyed by file and project. */
	coverage: Map<string, Set<string>>;
};

function asRecord(value: unknown): Record<string, unknown> | undefined {
	if (value === null || typeof value !== "object" || Array.isArray(value)) {
		return undefined;
	}
	return value as Record<string, unknown>;
}

function textField(
	record: Record<string, unknown>,
	name: string
): string | undefined {
	const value = record[name];
	return typeof value === "string" ? value : undefined;
}

function failuresOf(record: Record<string, unknown>): boolean {
	return Array.isArray(record.failures) && record.failures.length > 0;
}

function scriptPaths(coverage: Record<string, unknown>): string[] {
	const scripts = Array.isArray(coverage.scripts) ? coverage.scripts : [];
	const paths: string[] = [];
	for (const script of scripts) {
		const path = textField(asRecord(script) ?? {}, "path");
		if (path !== undefined) paths.push(path);
	}
	return paths;
}

function startFile(
	state: UnitState,
	event: Record<string, unknown>
): Result<void, string> {
	const file = textField(event, "file");
	const project = textField(event, "project");
	if (
		state.open !== undefined ||
		file === undefined ||
		project === undefined
	) {
		return err("file_start out of order");
	}
	state.open = { file, project, failed: false };
	return ok(undefined);
}

function noteTest(
	state: UnitState,
	event: Record<string, unknown>
): Result<void, string> {
	if (state.open === undefined) return err("test outside a file");
	if (textField(event, "outcome") === "failed" || failuresOf(event)) {
		state.open.failed = true;
	}
	return ok(undefined);
}

function endFile(
	state: UnitState,
	event: Record<string, unknown>
): Result<void, string> {
	const open = state.open;
	if (
		open === undefined ||
		textField(event, "file") !== open.file ||
		textField(event, "project") !== open.project
	) {
		return err("file_end out of order");
	}
	state.ends.push({
		file: open.file,
		project: open.project,
		outcome: textField(event, "outcome") ?? "",
		failed: open.failed || failuresOf(event),
		ranFiles: undefined,
	});
	state.open = undefined;
	return ok(undefined);
}

/** The key and the source paths of the coverage file that a coverage event points at. */
function coverageOf(
	readFile: ReadFile,
	event: Record<string, unknown>
): Result<{ key: string; ranFiles: string[] }, string> {
	const path = textField(event, "path");
	if (path === undefined || !COVERAGE_PATH.test(path)) {
		return err("coverage path is not a coverage file");
	}
	const text = readFile(path);
	if (text === undefined) return err(`missing ${path}`);
	if (sha256(text) !== textField(event, "sha256")) {
		return err(`${path} does not match its event`);
	}
	const coverage = asRecord(parseJsonOrUndefined(text));
	const file =
		coverage === undefined ? undefined : textField(coverage, "file");
	const project =
		coverage === undefined ? undefined : textField(coverage, "project");
	if (coverage === undefined || file === undefined || project === undefined) {
		return err(`${path} names no file or project`);
	}
	return ok({ key: `${file}\n${project}`, ranFiles: scriptPaths(coverage) });
}

function addCoverage(
	state: UnitState,
	event: Record<string, unknown>,
	readFile: ReadFile
): Result<void, string> {
	const found = coverageOf(readFile, event);
	if (found.isErr()) return err(found.error);
	const paths = state.coverage.get(found.value.key) ?? new Set<string>();
	for (const ranFile of found.value.ranFiles) paths.add(ranFile);
	state.coverage.set(found.value.key, paths);
	return ok(undefined);
}

function applyEvent(
	state: UnitState,
	event: Record<string, unknown>,
	readFile: ReadFile
): Result<void, string> {
	switch (textField(event, "t")) {
		case "file_start":
			return startFile(state, event);
		case "test":
			return noteTest(state, event);
		case "file_end":
			return endFile(state, event);
		case "coverage":
			return addCoverage(state, event, readFile);
		default:
			return ok(undefined);
	}
}

type Done = {
	exitCode: unknown;
	eventsSha: string | undefined;
	events: unknown;
	files: unknown;
};

function readDone(readFile: ReadFile): Done | undefined {
	const done = asRecord(parseJsonOrUndefined(readFile("DONE") ?? ""));
	if (done === undefined) return undefined;
	return {
		exitCode: done.exit_code,
		eventsSha: textField(done, "events_sha256"),
		events: done.events,
		files: done.files,
	};
}

type UnitTexts = { done: Done; lines: string[] };

/** DONE and the event lines, once they match each other and the exit status. */
function unitTexts(
	readFile: ReadFile,
	status: number | null
): Result<UnitTexts, string> {
	if (status !== RUNNER_OUTCOME_OK && status !== RUNNER_OUTCOME_FAILED) {
		return err(`runner exited with ${status ?? "a signal"}`);
	}
	const done = readDone(readFile);
	const eventsText = readFile("events.jsonl");
	if (done === undefined || eventsText === undefined) {
		return err("no DONE file or no events");
	}
	if (done.exitCode !== status) {
		return err("DONE does not match the runner exit code");
	}
	if (sha256(eventsText) !== done.eventsSha) {
		return err("events do not match DONE");
	}
	const lines = eventsText.split("\n").filter((line) => line.length > 0);
	if (lines.length !== done.events) return err("event count differs");
	return ok({ done, lines });
}

function applyLine(
	state: UnitState,
	line: string,
	readFile: ReadFile
): Result<void, string> {
	const event = asRecord(parseJsonOrUndefined(line));
	if (event === undefined || textField(event, "t") === undefined) {
		return err("an event is not an object with a type");
	}
	return applyEvent(state, event, readFile);
}

function unitOf(state: UnitState, done: Done): Result<RunUnit, string> {
	if (state.open !== undefined) return err("a file never ended");
	if (state.ends.length !== done.files)
		return err("file count differs from DONE");
	return ok({
		entries: state.ends.map((end) => {
			const paths = state.coverage.get(`${end.file}\n${end.project}`);
			return {
				...end,
				ranFiles: paths === undefined ? undefined : [...paths].sort(),
			};
		}),
	});
}

/**
 * Reads a runner run unit. Only a run that exited with 0 or 1 whose events
 * match DONE is read; anything else is an error.
 */
export function readRunUnit(
	readFile: ReadFile,
	status: number | null
): Result<RunUnit, string> {
	const texts = unitTexts(readFile, status);
	if (texts.isErr()) return err(texts.error);
	const state: UnitState = { open: undefined, ends: [], coverage: new Map() };
	for (const line of texts.value.lines) {
		const applied = applyLine(state, line, readFile);
		if (applied.isErr()) return err(applied.error);
	}
	return unitOf(state, texts.value.done);
}

/** The files that passed in every project they ran in, each with a coverage entry. Only the candidates are returned. */
export function passesOfUnit(
	unit: RunUnit,
	candidates: ReadonlySet<string>
): PassRun[] {
	const byFile = new Map<string, UnitEntry[]>();
	for (const entry of unit.entries) {
		const list = byFile.get(entry.file) ?? [];
		list.push(entry);
		byFile.set(entry.file, list);
	}
	const passes: PassRun[] = [];
	for (const [file, entries] of byFile) {
		if (!candidates.has(file)) continue;
		const isEveryPassed = entries.every(
			(entry) =>
				entry.outcome === PASSED &&
				!entry.failed &&
				entry.ranFiles !== undefined
		);
		if (!isEveryPassed) continue;
		const ranFiles = new Set<string>();
		for (const entry of entries) {
			const paths = entry.ranFiles ?? [];
			for (const ranFile of paths) ranFiles.add(ranFile);
		}
		passes.push({ testFile: file, ranFiles: [...ranFiles].sort() });
	}
	return passes;
}

function attributesOf(text: string): Record<string, string> {
	const attributes: Record<string, string> = {};
	for (const match of text.matchAll(ATTRIBUTE)) {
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
		.map((file) => ({ testFile: file, ranFiles: [] }));
}
