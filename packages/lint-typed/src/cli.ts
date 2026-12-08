#!/usr/bin/env bun
/**
 * Runs the typed rules through a tsgolint binary in headless mode and prints
 * each finding as `path:line:col  rule  message`. Each package's own
 * lint-typed.config.ts says what it lints and which rules apply; this runner
 * merges them (config.ts). A `tsgolint-disable` comment that suppresses nothing
 * is a finding too.
 *
 * Usage: bun packages/lint-typed/src/cli.ts [--format json] [path ...]
 * With no path, the command lints what lies under the directory it runs in, so
 * the repo root lints every package and a package's lint script lints itself.
 * `--format json` prints the findings as one JSON array (for a test or a tool).
 * The binary is the pinned release (src/pin.json), fetched once and verified by
 * hash. JOS_TSGOLINT=/path/to/tsgolint overrides it (a local fork build).
 * Exit: 0 clean, 1 findings, 2 tool error or bad usage.
 */
import { resolve } from "node:path";

import { err, ok, type Result } from "neverthrow";

import { loadScope } from "./config.ts";
import { selectFiles } from "./files.ts";
import {
	type Diagnostic,
	diagnosticsFrom,
	type Finding,
	findingsFrom,
	sortFindings,
} from "./findings.ts";
import { buildPayload, type Payload } from "./payload.ts";
import { type BinaryOutput, resolveBinary, runBinary } from "./run.ts";

const ROOT = resolve(import.meta.dir, "../../..");
const CLEAN_EXIT = 0;
const FINDINGS_EXIT = 1;
const TOOL_ERROR_EXIT = 2;
const MS_PER_SECOND = 1000;
const SECONDS_DECIMALS = 1;
const FORMAT_FLAG = "--format";
const CURRENT_DIRECTORY = ".";

/** The output format, and the paths the command selects. */
export type Arguments = { format: "text" | "json"; paths: string[] };

/** The findings of one run, and how much it checked. */
type Report = { findings: Finding[]; files: number; seconds: number };

/** Reads `--format text|json` before the paths; anything else is a path. */
export function parseArguments(argv: string[]): Result<Arguments, Error> {
	if (argv[0] !== FORMAT_FLAG) return ok({ format: "text", paths: argv });
	const format = argv[1];
	if (format !== "text" && format !== "json") {
		return err(new Error(`${FORMAT_FLAG} must be text or json`));
	}
	return ok({ format, paths: argv.slice(2) });
}

function elapsed(started: number): number {
	return (performance.now() - started) / MS_PER_SECOND;
}

/** The number of (file, rule set) pairs the payload checks. */
function countChecked(payload: Payload): number {
	return payload.configs.reduce(
		(count, config) => count + config.file_paths.length,
		0
	);
}

/** The binary's output for the payload: the pinned or local binary, run headless. */
async function runTypedRules(
	payload: Payload,
	environment: Record<string, string | undefined>
): Promise<Result<BinaryOutput, Error>> {
	const binary = await resolveBinary(ROOT, environment, (line) => {
		console.error(`lint:typed: ${line}`);
	});
	if (binary.isErr()) return err(binary.error);
	return runBinary(binary.value, payload, ROOT);
}

/** The findings for the paths: the rules run on the selected files, and the
 *  directive problems are reported even when no rule runs. */
async function lint(
	paths: string[],
	environment: Record<string, string | undefined>,
	started: number
): Promise<Result<Report, Error>> {
	const scope = await loadScope(ROOT);
	if (scope.isErr()) return err(scope.error);
	const given = paths.length === 0 ? [CURRENT_DIRECTORY] : paths;
	const selection = selectFiles(
		scope.value.files,
		given,
		ROOT,
		process.cwd()
	);
	if (selection.isErr()) {
		return err(new Error(`no linted files under ${selection.error.path}`));
	}
	const files = selection.value;
	const payload = buildPayload(files, scope.value.groups, ROOT);
	const checked = countChecked(payload);
	const output =
		checked === 0
			? ok(undefined)
			: await runTypedRules(payload, environment);
	if (output.isErr()) return err(output.error);
	const diagnostics: Result<Diagnostic[], Error> =
		output.value === undefined
			? ok([])
			: diagnosticsFrom(
					output.value.stdout,
					output.value.stderr,
					output.value.exitCode
				);
	if (diagnostics.isErr()) return err(diagnostics.error);
	const found = await findingsFrom(ROOT, diagnostics.value, files);
	if (found.isErr()) return err(found.error);
	return ok({
		findings: sortFindings(found.value),
		files: checked,
		seconds: elapsed(started),
	});
}

function printJsonReport(report: Report): void {
	console.log(JSON.stringify(report.findings));
}

function printTextReport(report: Report): void {
	for (const finding of report.findings) {
		console.log(
			`${finding.file}:${finding.line}:${finding.column}  ${finding.rule}  ${finding.message}`
		);
	}
	const perRule = new Map<string, number>();
	for (const finding of report.findings) {
		perRule.set(finding.rule, (perRule.get(finding.rule) ?? 0) + 1);
	}
	const byRule = [...perRule].sort(([left], [right]) =>
		left.localeCompare(right)
	);
	for (const [rule, count] of byRule) {
		console.log(`  ${rule}: ${count}`);
	}
	const files = new Set(report.findings.map((finding) => finding.file)).size;
	console.log(
		`${report.findings.length} finding(s) in ${files} file(s); ${report.files} file(s) checked in ${report.seconds.toFixed(SECONDS_DECIMALS)}s`
	);
}

/** Runs the lint and prints its report; returns the exit code. */
export async function main(
	{ format, paths }: Arguments,
	environment: Record<string, string | undefined>
): Promise<number> {
	const started = performance.now();
	const outcome = await lint(paths, environment, started);
	if (outcome.isErr()) {
		console.error(`lint:typed: ${outcome.error.message}`);
		return TOOL_ERROR_EXIT;
	}
	if (format === "json") printJsonReport(outcome.value);
	else printTextReport(outcome.value);
	return outcome.value.findings.length === 0 ? CLEAN_EXIT : FINDINGS_EXIT;
}

if (import.meta.main) {
	const parsed = parseArguments(process.argv.slice(2));
	if (parsed.isErr()) {
		console.error(`lint:typed: ${parsed.error.message}`);
		process.exitCode = TOOL_ERROR_EXIT;
	} else {
		process.exitCode = await main(parsed.value, process.env);
	}
}
