#!/usr/bin/env bun
/**
 * Runs oxlint on the paths given and prints each finding as
 * `path:line:col  rule  message`, as lint:typed does (cli.ts). oxlint cannot
 * run the typed rules, so an `oxlint-disable` comment that names only typed
 * rules looks unused to it. Those unused-directive reports are dropped here,
 * because lint:typed is what reads those comments. Every other report stays.
 *
 * Usage: bun packages/lint-typed/src/oxlint.ts [oxlint args ...]
 * Run it from the directory the paths are relative to. The args go to oxlint
 * after `-f json --deny-warnings --report-unused-disable-directives`.
 * Exit: 0 clean, 1 findings, 2 oxlint did not run or its output did not parse.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";

import { err, ok, Result, ResultAsync } from "neverthrow";

import { loadScope } from "./config.ts";
import {
	CLEAN_EXIT,
	FINDINGS_EXIT,
	ROOT,
	STDERR_TAIL_CHARS,
	TOOL_ERROR_EXIT,
	UNUSED_RULE,
} from "./constants.ts";
import { toError } from "./errors.ts";
import { type Finding, formatFinding } from "./findings.ts";
import { ownerOf, rulesOf, typedRuleNames } from "./ownership.ts";

const OXLINT_FLAGS = [
	"-f",
	"json",
	"--deny-warnings",
	"--report-unused-disable-directives",
];
/** oxlint exits 1 when it reports findings (with --deny-warnings); any other
 *  non-zero exit means it did not lint. */
const OXLINT_REPORT_EXITS = [0, 1];
const UNKNOWN_RULE = "unknown";
const UNUSED = /^Unused oxlint-(?:disable|enable) directive\b/u;
const UNUSED_FROM_RULE = /\bfrom (\S+)\)\.$/u;
const DIRECTIVE_KEYWORD = /oxlint-(?:disable|enable)(?:-next-line|-line)?/u;
const BLOCK_COMMENT_END = /\*\/\s*$/u;
const CODE_RULE = /\(([^()]*)\)$/u;

/** oxlint's JS launcher, run by bun so it works wherever bun does (no `.exe`
 *  is needed on Windows). The package's exports map hides its bin, so the
 *  package.json names the launcher. */
function oxlintCommand(): Result<string[], Error> {
	const manifestPath = Result.fromThrowable(
		() => Bun.resolveSync("oxlint/package.json", ROOT),
		toError
	)();
	if (manifestPath.isErr()) return err(manifestPath.error);
	const manifest = Result.fromThrowable(
		() =>
			JSON.parse(readFileSync(manifestPath.value, "utf8")) as {
				bin?: Record<string, string>;
			},
		toError
	)();
	if (manifest.isErr()) return err(manifest.error);
	const launcher = manifest.value.bin?.oxlint;
	if (launcher === undefined) {
		return err(new Error(`${manifestPath.value} names no oxlint bin`));
	}
	return ok([
		process.execPath,
		resolve(dirname(manifestPath.value), launcher),
	]);
}

/** What one oxlint run printed and how it exited. */
export type OxlintRun = { exitCode: number; stdout: string; stderr: string };

/** Runs oxlint with `args` in `cwd`. stdout goes to a file, not a pipe: the JS
 *  launcher run by bun is cut off at 64 KiB when its stdout is a pipe. */
export async function runOxlint(
	args: string[],
	cwd: string
): Promise<Result<OxlintRun, Error>> {
	const command = oxlintCommand();
	if (command.isErr()) return err(command.error);
	const directory = Result.fromThrowable(
		() => mkdtempSync(join(tmpdir(), "oxlint-run-")),
		toError
	)();
	if (directory.isErr()) return err(directory.error);
	const stdoutFile = join(directory.value, "stdout");
	const run = await ResultAsync.fromPromise(
		collectRun([...command.value, ...args], cwd, stdoutFile),
		toError
	);
	const removed = Result.fromThrowable(() => {
		rmSync(directory.value, { recursive: true, force: true });
	}, toError)();
	if (removed.isErr()) return err(removed.error);
	return run;
}

/** Spawns the command and reads its exit, its stderr, and its stdout file. */
async function collectRun(
	command: string[],
	cwd: string,
	stdoutFile: string
): Promise<OxlintRun> {
	const child = Bun.spawn(command, {
		cwd,
		stdout: Bun.file(stdoutFile),
		stderr: "pipe",
	});
	const [stderr, exitCode] = await Promise.all([
		new Response(child.stderr).text(),
		child.exited,
	]);
	return { exitCode, stdout: readFileSync(stdoutFile, "utf8"), stderr };
}

/** A diagnostic as oxlint's JSON gives it. Every field may be missing. */
type Diagnostic = Record<string, unknown>;

type Span = { offset: number; length: number; line: number; column: number };

const parseJson = Result.fromThrowable((text: string): unknown =>
	JSON.parse(text)
);

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The primary label's span: UTF-8 byte offsets, and the line and column. */
function spanOf(diagnostic: Diagnostic): Span | undefined {
	const labels = diagnostic.labels;
	if (!Array.isArray(labels) || !isRecord(labels[0])) return undefined;
	const span = labels[0].span;
	if (!isRecord(span)) return undefined;
	const { offset, length, line, column } = span;
	if (
		typeof offset !== "number" ||
		typeof length !== "number" ||
		typeof line !== "number" ||
		typeof column !== "number"
	) {
		return undefined;
	}
	return { offset, length, line, column };
}

/** The source bytes under the span, decoded; undefined when the file is unreadable. */
function sourceUnder(
	file: string,
	span: Span,
	cwd: string
): string | undefined {
	const read = Result.fromThrowable(() => readFileSync(resolve(cwd, file)));
	const bytes = read();
	if (bytes.isErr()) return undefined;
	return bytes.value
		.subarray(span.offset, span.offset + span.length)
		.toString("utf8");
}

/** The rule names in an oxlint directive comment: the text after the keyword,
 *  without a block comment's closing marker. Undefined when there is no keyword. */
function directiveRules(comment: string): string[] | undefined {
	const keyword = DIRECTIVE_KEYWORD.exec(comment);
	if (!keyword) return undefined;
	const after = comment
		.slice(keyword.index + keyword[0].length)
		.replace(BLOCK_COMMENT_END, "");
	return rulesOf(after);
}

/** True when the diagnostic is an unused-directive report whose directive
 *  names only typed rules. Anything it cannot prove is kept. */
function isTypedOnlyUnused(
	diagnostic: Diagnostic,
	typed: ReadonlySet<string>,
	cwd: string
): boolean {
	if (
		diagnostic.code !== undefined ||
		typeof diagnostic.message !== "string" ||
		!UNUSED.test(diagnostic.message)
	) {
		return false;
	}
	const message = diagnostic.message;
	const fromRule = UNUSED_FROM_RULE.exec(message)?.[1];
	if (fromRule !== undefined) return typed.has(fromRule);
	return directiveIsTypedOnly(diagnostic, typed, cwd);
}

/** True when the comment under the span is a directive naming only typed rules. */
function directiveIsTypedOnly(
	diagnostic: Diagnostic,
	typed: ReadonlySet<string>,
	cwd: string
): boolean {
	const span = spanOf(diagnostic);
	const file = diagnostic.filename;
	if (span === undefined || typeof file !== "string") return false;
	const comment = sourceUnder(file, span, cwd);
	if (comment === undefined) return false;
	const names = directiveRules(comment);
	return (
		names !== undefined &&
		names.length > 0 &&
		ownerOf(names, typed) === "typed"
	);
}

/** The rule a printed finding names: the code's rule, or a fixed name for an
 *  unused-directive report and for a diagnostic with no code. */
function ruleOf(diagnostic: Diagnostic): string {
	const code = diagnostic.code;
	if (typeof code === "string") return CODE_RULE.exec(code)?.[1] ?? code;
	const message = diagnostic.message;
	return typeof message === "string" && UNUSED.test(message)
		? UNUSED_RULE
		: UNKNOWN_RULE;
}

function findingOf(diagnostic: Diagnostic, cwd: string): Finding {
	const message =
		typeof diagnostic.message === "string"
			? diagnostic.message
			: "(no message)";
	const span = spanOf(diagnostic);
	const file =
		typeof diagnostic.filename === "string"
			? relative(ROOT, resolve(cwd, diagnostic.filename))
			: "(unknown file)";
	return {
		file,
		line: span?.line ?? 0,
		column: span?.column ?? 0,
		rule: ruleOf(diagnostic),
		message,
	};
}

/** The findings in oxlint's parsed JSON output, with the typed-only unused
 *  reports dropped. A value that is not oxlint's output fails the run. */
export function findingsFromOutput(
	output: unknown,
	cwd: string,
	typed: ReadonlySet<string>
): Result<Finding[], Error> {
	if (!isRecord(output) || !Array.isArray(output.diagnostics)) {
		return err(new Error("oxlint output has no diagnostics array"));
	}
	const findings: Finding[] = [];
	for (const entry of output.diagnostics) {
		const diagnostic: Diagnostic = isRecord(entry) ? entry : {};
		if (!isTypedOnlyUnused(diagnostic, typed, cwd)) {
			findings.push(findingOf(diagnostic, cwd));
		}
	}
	return ok(findings);
}

/** Runs oxlint with `args` in `cwd` and returns the findings it leaves. */
export async function findingsOf(
	args: string[],
	cwd: string,
	typed: ReadonlySet<string>
): Promise<Result<Finding[], Error>> {
	const run = await runOxlint([...args, ...OXLINT_FLAGS], cwd);
	if (run.isErr()) return err(run.error);
	return findingsFromRun({ ...run.value, cwd, typed });
}

/** The findings from one oxlint run's exit code and output. A non-zero exit
 *  with no diagnostics in the JSON means oxlint did not lint: a tool error. */
export function findingsFromRun(run: {
	exitCode: number;
	stdout: string;
	stderr: string;
	cwd: string;
	typed: ReadonlySet<string>;
}): Result<Finding[], Error> {
	const tail = (run.stderr || run.stdout).slice(-STDERR_TAIL_CHARS);
	if (!OXLINT_REPORT_EXITS.includes(run.exitCode)) {
		return err(new Error(`oxlint exited ${run.exitCode}: ${tail}`));
	}
	const parsed = parseJson(run.stdout);
	if (parsed.isErr()) {
		return err(new Error(`oxlint output is not JSON: ${tail}`));
	}
	const output = parsed.value;
	const diagnostics =
		isRecord(output) && Array.isArray(output.diagnostics)
			? output.diagnostics.length
			: 0;
	if (run.exitCode !== CLEAN_EXIT && diagnostics === 0) {
		return err(
			new Error(
				`oxlint exited ${run.exitCode} with no diagnostics: ${tail}`
			)
		);
	}
	return findingsFromOutput(output, run.cwd, run.typed);
}

/** Lints, prints the report and returns the exit code. */
export async function main(
	args: string[],
	cwd: string,
	typed: ReadonlySet<string>
): Promise<number> {
	const found = await findingsOf(args, cwd, typed);
	if (found.isErr()) {
		console.error(`oxlint: ${found.error.message}`);
		return TOOL_ERROR_EXIT;
	}
	for (const finding of found.value) {
		console.log(formatFinding(finding));
	}
	console.log(`${found.value.length} finding(s)`);
	return found.value.length === 0 ? CLEAN_EXIT : FINDINGS_EXIT;
}

if (import.meta.main) {
	const scope = await loadScope(ROOT);
	if (scope.isErr()) {
		console.error(`oxlint: ${scope.error.message}`);
		process.exitCode = TOOL_ERROR_EXIT;
	} else {
		process.exitCode = await main(
			process.argv.slice(2),
			process.cwd(),
			typedRuleNames(scope.value.groups)
		);
	}
}
