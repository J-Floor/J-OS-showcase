// Builds the calls of one request from the command line: one call, repeated positional
// targets for the command's one required id arg, or JSON lines on stdin. Capped at 50.
import { err, ok, Result } from "neverthrow";

import type { HeldItem } from "./approvalMachine.ts";
import { CliError, usageError } from "./cliError.ts";
import type { ArgumentKind, ArgumentSpec } from "./flags.ts";
import { isPlainObject } from "./guards.ts";

const BATCH_MAX = 50;

type BuildInput = {
	command: string;
	/** The args the command line gave: flags, and the id arg when it is not a batch target. */
	shared: Record<string, unknown>;
	/** The one required id arg that positional targets fill, when the command has exactly one. */
	batchArgument: string | undefined;
	targets: readonly string[];
	/** The JSON objects read from stdin, one call each; undefined without --stdin. */
	stdin: readonly Record<string, unknown>[] | undefined;
};

/** One JSON object per non-empty line. */
export function parseStdinLines(
	text: string
): Result<Record<string, unknown>[], CliError> {
	const lines = text
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line !== "");
	const objects: Record<string, unknown>[] = [];
	for (const [index, line] of lines.entries()) {
		const parsed = Result.fromThrowable(
			() => JSON.parse(line) as unknown,
			() => usageError(`Line ${index + 1} of stdin is not JSON.`)
		)();
		if (parsed.isErr()) return err(parsed.error);
		if (!isPlainObject(parsed.value))
			return err(
				usageError(`Line ${index + 1} of stdin is not a JSON object.`)
			);
		objects.push(parsed.value);
	}
	return ok(objects);
}

const KIND_WORDS: Record<ArgumentKind, string> = {
	string: "text",
	id: "an id",
	number: "a number",
	boolean: "true or false",
	json: "JSON",
	choice: "one of the listed words",
};

function kindWordsOf(spec: ArgumentSpec): string {
	return spec.kind === "choice" ? `one of ${(spec.choices ?? []).join(", ")}` : KIND_WORDS[spec.kind];
}

function fitsKind(spec: ArgumentSpec, value: unknown): boolean {
	switch (spec.kind) {
		case "string":
		case "id":
			return typeof value === "string";
		case "number":
			return typeof value === "number" && Number.isFinite(value);
		case "boolean":
			return typeof value === "boolean";
		case "choice":
			return typeof value === "string" && (spec.choices ?? []).includes(value);
		case "json":
			return true;
	}
}

/** The first stdin value the command cannot take, checked before anything is requested. Undefined when all fit. */
export function stdinKindError(
	lines: readonly Record<string, unknown>[],
	specs: readonly ArgumentSpec[]
): CliError | undefined {
	for (const [index, line] of lines.entries()) {
		for (const [name, value] of Object.entries(line)) {
			const spec = specs.find((item) => item.name === name);
			const where = `Line ${index + 1} of stdin`;
			if (spec === undefined)
				return usageError(
					`${where}: "${name}" is not an argument of this command.`
				);
			if (!fitsKind(spec, value))
				return usageError(
					`${where}: "${name}" must be ${kindWordsOf(spec)}.`
				);
		}
	}
	return undefined;
}

function callsOf(input: BuildInput): Record<string, unknown>[] {
	if (input.stdin !== undefined)
		return input.stdin.map((line) => ({ ...input.shared, ...line }));
	if (input.batchArgument !== undefined && input.targets.length > 0) {
		const batchArgument = input.batchArgument;
		return input.targets.map((target) => ({
			...input.shared,
			[batchArgument]: target,
		}));
	}
	return [input.shared];
}

/** The calls of one request. Refuses an empty batch, both target kinds at once, and more than 50 calls. */
export function buildItems(input: BuildInput): Result<HeldItem[], CliError> {
	if (input.stdin !== undefined && input.targets.length > 0)
		return err(
			usageError("Give either positional targets or --stdin, not both.")
		);
	if (input.targets.length > 0 && input.batchArgument === undefined)
		return err(
			usageError(
				"This command takes one call at a time: positional targets are not allowed."
			)
		);
	if (input.stdin?.length === 0)
		return err(
			usageError("--stdin has no calls: send one JSON object per line.")
		);
	const calls = callsOf(input);
	if (calls.length > BATCH_MAX)
		return err(
			usageError(
				`A request takes at most ${BATCH_MAX} calls; this one has ${calls.length}.`
			)
		);
	return ok(calls.map((args) => ({ command: input.command, args })));
}
