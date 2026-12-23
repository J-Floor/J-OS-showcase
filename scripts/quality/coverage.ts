/**
 * Which test files ran a place in the code, from the run units that the test
 * jobs already write (jos-test-run/2): one V8 coverage flush per test file,
 * and the source map of each module as it ran.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { ROOT } from "./checkout.ts";

const NANOSECONDS_PER_MILLISECOND = 1_000_000;
const BASE64 =
	"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const VLQ_CONTINUES = 32;
const VLQ_DIGIT = 31;

/** One mapping: an offset in the code that ran, and its place in the source. */
export type Segment = { offset: number; line: number; column: number };

type Range = { startOffset: number; endOffset: number; count: number };

export type Script = {
	path: string;
	transformed_sha256: string;
	functions: { ranges: Range[] }[];
};

type UnitEvent = {
	t: string;
	path?: string;
	file?: string;
	duration_ns?: number;
	transformed_sha256?: string;
	map_sha256?: string | null;
	wrapper?: { prefix_utf16?: number };
};

/** A place in a source file, both counted from 1. */
export type Place = { line: number; column: number };

export type Coverage = {
	/** The test files that ran the place, or nothing when no unit has the module. */
	filesFor(module: string, place: Place): string[] | undefined;
	/** Milliseconds per test file, by its path from the root. */
	durations: Map<string, number>;
};

/** The numbers of one VLQ-coded mapping. */
function numbersOf(text: string): number[] {
	const numbers: number[] = [];
	let value = 0;
	let factor = 1;
	for (const letter of text) {
		const digit = BASE64.indexOf(letter);
		value += (digit % VLQ_CONTINUES) * factor;
		factor *= VLQ_CONTINUES;
		if (digit > VLQ_DIGIT) continue;
		const half = Math.floor(value / 2);
		numbers.push(value % 2 === 1 ? -half : half);
		value = 0;
		factor = 1;
	}
	return numbers;
}

/** Decodes a source map of one source into segments, in the order of the code. */
export function segmentsOf(mappings: string, code: string): Segment[] {
	const segments: Segment[] = [];
	let lineStart = 0;
	let line = 0;
	let column = 0;
	const codeLines = code.split("\n");
	for (const [index, text] of mappings.split(";").entries()) {
		let generatedColumn = 0;
		for (const part of text.split(",").filter((entry) => entry !== "")) {
			const numbers = numbersOf(part);
			const [step, , lineStep, columnStep] = numbers;
			generatedColumn += step;
			// A part with one number has no place in the source.
			if (numbers.length === 1) continue;
			line += lineStep;
			column += columnStep;
			segments.push({
				offset: lineStart + generatedColumn,
				line: line + 1,
				column: column + 1,
			});
		}
		lineStart += (codeLines[index]?.length ?? 0) + 1;
	}
	return segments;
}

/** The segment that holds a place: the last one at or before it on its line,
 *  else the first one on the line. */
export function segmentAt(
	segments: readonly Segment[],
	place: Place
): Segment | undefined {
	const onLine = segments
		.filter((segment) => segment.line === place.line)
		.toSorted((left, right) => left.column - right.column);
	return (
		onLine.findLast((segment) => segment.column <= place.column) ??
		onLine[0]
	);
}

/** Whether V8 counted the offset: the smallest range around it decides. */
export function didRun(script: Pick<Script, "functions">, offset: number) {
	const around = script.functions
		.flatMap((entry) => entry.ranges)
		.filter(
			(range) => range.startOffset <= offset && offset < range.endOffset
		)
		.toSorted(
			(left, right) =>
				left.endOffset -
				left.startOffset -
				(right.endOffset - right.startOffset)
		);
	return (around[0]?.count ?? 0) > 0;
}

/** The units under a directory, or else the ones each package wrote last. */
function unitsIn(directory: string | undefined): string[] {
	if (directory === undefined)
		return ["apps", "packages"].flatMap((group) =>
			readdirSync(path.join(ROOT, group))
				.map((name) => path.join(ROOT, group, name, ".turbo-test/run"))
				.filter((unit) => existsSync(path.join(unit, "events.jsonl")))
		);
	if (!existsSync(directory)) return [];
	return readdirSync(directory, { recursive: true, encoding: "utf8" })
		.filter((file) => path.basename(file) === "events.jsonl")
		.map((file) => path.join(directory, path.dirname(file)));
}

type Mapped = { segments: Segment[]; prefix: number };

/** Reads the units, for these modules only. */
export function readCoverage(
	directory: string | undefined,
	modules: ReadonlySet<string>
): Coverage {
	const durations = new Map<string, number>();
	const mapped = new Map<string, Mapped>();
	const runs = new Map<string, { file: string; script: Script }[]>();
	function take(unit: string, event: UnitEvent): void {
		const { t: kind, file, path: name = "" } = event;
		if (kind === "file_end" && file !== undefined)
			durations.set(
				file,
				(event.duration_ns ?? 0) / NANOSECONDS_PER_MILLISECOND
			);
		if (kind === "source" && modules.has(name))
			addSource(mapped, unit, event);
		if (kind === "coverage") addRuns(runs, modules, path.join(unit, name));
	}
	for (const unit of unitsIn(directory)) {
		const lines = readFileSync(path.join(unit, "events.jsonl"), "utf8")
			.split("\n")
			.filter((line) => line !== "");
		for (const line of lines) take(unit, JSON.parse(line) as UnitEvent);
	}
	return {
		durations,
		filesFor(module, place) {
			return runs
				.get(module)
				?.filter(({ script }) => {
					const source = mapped.get(script.transformed_sha256);
					const segment = segmentAt(source?.segments ?? [], place);
					return (
						source !== undefined &&
						segment !== undefined &&
						didRun(script, segment.offset + source.prefix)
					);
				})
				.map(({ file }) => file);
		},
	};
}

function addSource(
	mapped: Map<string, Mapped>,
	unit: string,
	event: UnitEvent
): void {
	const { transformed_sha256: sha, map_sha256: map } = event;
	if (sha === undefined || map === undefined || map === null) return;
	const sources = path.join(unit, "sources");
	const { mappings } = JSON.parse(
		readFileSync(path.join(sources, `${map}.map`), "utf8")
	) as { mappings: string };
	mapped.set(sha, {
		segments: segmentsOf(
			mappings,
			readFileSync(path.join(sources, `${sha}.js`), "utf8")
		),
		prefix: event.wrapper?.prefix_utf16 ?? 0,
	});
}

function addRuns(
	runs: Map<string, { file: string; script: Script }[]>,
	modules: ReadonlySet<string>,
	flushFile: string
): void {
	const flush = JSON.parse(readFileSync(flushFile, "utf8")) as {
		file?: string;
		scripts: Script[];
	};
	const { file, scripts } = flush;
	if (file === undefined) return;
	for (const script of scripts) {
		if (!modules.has(script.path)) continue;
		const known = runs.get(script.path);
		if (known === undefined) runs.set(script.path, [{ file, script }]);
		else known.push({ file, script });
	}
}
