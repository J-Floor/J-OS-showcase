/**
 * Turns the binary's diagnostics into the findings a run prints: each
 * diagnostic a disable comment does not cover, then each directive problem.
 */
import { join, relative } from "node:path";

import { err, ok, type Result, ResultAsync } from "neverthrow";

import { STDERR_TAIL_CHARS } from "./constants.ts";
import { createDisableIndex } from "./disables.ts";
import { toError } from "./errors.ts";
import { decodeFrames, FRAME } from "./frames.ts";
import { lineColumnLocator } from "./position.ts";

/** A diagnostic as the binary reports it. Ranges are UTF-8 byte offsets. */
export type Diagnostic = {
	file_path: string;
	rule: string;
	range: { pos: number; end: number };
	message: { description: string };
};

/** One line of the report: where, which rule, and what it says. */
export type Finding = {
	file: string;
	line: number;
	column: number;
	rule: string;
	message: string;
};

function isDiagnostic(body: unknown): body is Diagnostic {
	if (typeof body !== "object" || body === null) return false;
	const candidate = body as Partial<Diagnostic>;
	return (
		typeof candidate.file_path === "string" &&
		typeof candidate.rule === "string" &&
		typeof candidate.range?.pos === "number" &&
		typeof candidate.message?.description === "string"
	);
}

/** One finding as a report line: `path:line:column  rule  message`. */
export function formatFinding(finding: Finding): string {
	return `${finding.file}:${finding.line}:${finding.column}  ${finding.rule}  ${finding.message}`;
}

/** The diagnostics in the binary's output, or the error that stopped it. A
 *  tool error frame, or a non-zero exit, fails the run. */
export function diagnosticsFrom(
	stdout: Uint8Array,
	stderr: string,
	exitCode: number
): Result<Diagnostic[], Error> {
	if (exitCode !== 0) {
		const tail = stderr.slice(-STDERR_TAIL_CHARS);
		return err(new Error(`tsrs-lint exited ${exitCode}: ${tail}`));
	}
	const decoded = decodeFrames(stdout);
	if (decoded.isErr()) {
		return err(
			new Error(`tsrs-lint output is not frames: ${decoded.error}`)
		);
	}
	const failure = decoded.value.find((frame) => frame.type === FRAME.error);
	if (failure !== undefined) {
		return err(
			new Error(
				`tsrs-lint reported an error: ${JSON.stringify(failure.body)}`
			)
		);
	}
	const diagnostics = decoded.value
		.filter((frame) => frame.type === FRAME.diagnostic)
		.map((frame) => frame.body);
	return diagnostics.every((diagnostic) => isDiagnostic(diagnostic))
		? ok(diagnostics)
		: err(new Error("tsrs-lint sent a diagnostic in an unknown shape"));
}

/**
 * The findings in one file (`file` is repo-relative): its diagnostics a disable
 * comment does not cover, then each directive problem in its text. `typed` is
 * the set of rule names lint:typed runs.
 */
export function fileFindings(
	file: string,
	text: string,
	diagnostics: Diagnostic[],
	typed: ReadonlySet<string>
): Result<Finding[], Error> {
	return createDisableIndex(text, file, typed).map((disables) => {
		const locate = lineColumnLocator(text);
		const findings: Finding[] = [];
		for (const diagnostic of diagnostics) {
			const at = locate(diagnostic.range.pos);
			if (disables.isDisabled(at.line, at.column, diagnostic.rule))
				continue;
			findings.push({
				file,
				line: at.line,
				column: at.column,
				rule: diagnostic.rule,
				message: diagnostic.message.description.split("\n")[0] ?? "",
			});
		}
		for (const problem of disables.problems()) {
			findings.push({ file, ...problem });
		}
		return findings;
	});
}

/**
 * Every finding in `files` (repo-relative), and in each file the diagnostics
 * name. Each file is read once.
 */
export async function findingsFrom(
	root: string,
	diagnostics: Diagnostic[],
	files: string[],
	typed: ReadonlySet<string>
): Promise<Result<Finding[], Error>> {
	const byFile = new Map<string, Diagnostic[]>();
	for (const diagnostic of diagnostics) {
		const file = relative(root, diagnostic.file_path);
		const list = byFile.get(file) ?? [];
		list.push(diagnostic);
		byFile.set(file, list);
	}
	const every = [...new Set([...files, ...byFile.keys()])];
	const findings: Finding[] = [];
	for (const file of every) {
		const read = await ResultAsync.fromPromise(
			Bun.file(join(root, file)).text(),
			toError
		);
		if (read.isErr()) return err(read.error);
		const found = fileFindings(
			file,
			read.value,
			byFile.get(file) ?? [],
			typed
		);
		if (found.isErr()) return err(found.error);
		findings.push(...found.value);
	}
	return ok(findings);
}

/** Findings sorted by file, then line, then column. */
export function sortFindings(findings: Finding[]): Finding[] {
	return [...findings].sort(
		(left, right) =>
			left.file.localeCompare(right.file) ||
			left.line - right.line ||
			left.column - right.column
	);
}
