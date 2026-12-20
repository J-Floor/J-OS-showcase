import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";

import type { PassRun } from "./passed.ts";
import { createPassRecord } from "./passed.ts";
import {
	chunkArguments,
	type CommandOutcome,
	type CommandSpec,
	type JobDependencies,
	type PreparedRun,
	runPlainJob,
	runReadOnlySteps,
	RUN_LIST_MINIMUM,
	runSelectedJob,
	type SelectedJob,
	selectFiles,
	summaryLines,
} from "./run.ts";
import { passesOfBunReport, passesOfUnit, readRunUnit } from "./runUnit.ts";
import { writeRepository } from "./testRepository.ts";

/** Longer than the change-time tick of common file systems. */
const TICK_MS = 25;

function discardOutput(): void {
	// The test does not read what a step printed.
}

function bunReport(suites: string): string {
	return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="bun test" tests="2">\n${suites}\n</testsuites>\n`;
}

function bunSuite(file: string, failures: number, tests = 1): string {
	return `  <testsuite name="${file}" file="${file}" tests="${tests}" failures="${failures}" skipped="0"></testsuite>`;
}

function onlyBPassed(file: string): boolean {
	return file === "b.test.ts";
}

function stepSpec(name: string): CommandSpec {
	return { name, command: "true", args: [], cwd: "/", capture: true };
}

function fixture(files: Record<string, string>): string {
	return writeRepository(files, "jos-affected-run-record-");
}

function recordFor(root: string) {
	return createPassRecord({
		repositoryRoot: root,
		dependencies: new Map(),
		globDependencies: new Map(),
		workspaces: [],
		barrels: new Set(),
		broadDependencies: new Map(),
		mockCandidates: new Map(),
		directory: path.join(root, ".store"),
		environment: {},
		runtime: { bun: "1", node: "1", platform: "linux", arch: "x64" },
	});
}

function sha(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

type FileSpec = {
	file: string;
	project?: string;
	outcome?: "passed" | "failed";
	ranFiles?: string[];
	withoutCoverage?: boolean;
};

/** A run unit as the runner writes it, with correct hashes unless a test damages it. */
function buildUnit(
	files: FileSpec[],
	options: { exitCode?: number } = {}
): Map<string, string> {
	const lines: string[] = [];
	const coverage = new Map<string, string>();
	let sequence = 0;
	for (const spec of files) {
		const project = spec.project ?? "shared";
		const outcome = spec.outcome ?? "passed";
		const failures = outcome === "failed" ? ["boom"] : [];
		lines.push(
			JSON.stringify({
				t: "file_start",
				file: spec.file,
				project,
				environment: "node",
			}),
			JSON.stringify({
				t: "test",
				file: spec.file,
				project,
				name_path: ["suite", "case"],
				occurrence: 0,
				outcome,
				failures,
			}),
			JSON.stringify({
				t: "file_end",
				file: spec.file,
				project,
				outcome,
				failures,
			})
		);
		if (spec.withoutCoverage !== true) {
			const coveragePath = `coverage/${sequence}.json`;
			const body = JSON.stringify({
				seq: sequence,
				file: spec.file,
				project,
				environment: "node",
				scripts: (spec.ranFiles ?? []).map((scriptPath) => ({
					script_id: "1",
					url: `/somewhere/${scriptPath}`,
					path: scriptPath,
					transformed_sha256: "x",
					functions: [],
				})),
			});
			coverage.set(coveragePath, body);
			lines.push(
				JSON.stringify({
					t: "coverage",
					seq: sequence,
					path: coveragePath,
					sha256: sha(body),
				})
			);
			sequence += 1;
		}
	}
	const events = `${lines.join("\n")}\n`;
	const done = {
		schema: "jos-test-run/2",
		events_sha256: sha(events),
		events: lines.length,
		files: files.length,
		exit_code:
			options.exitCode ??
			(files.some((spec) => spec.outcome === "failed") ? 1 : 0),
	};
	return new Map([
		["DONE", JSON.stringify(done)],
		["events.jsonl", events],
		...coverage,
	]);
}

function readerOf(
	unit: Map<string, string>
): (name: string) => string | undefined {
	return (name) => unit.get(name);
}

function passesFor(
	unit: Map<string, string>,
	status: number | null,
	candidates: string[]
): PassRun[] {
	const read = readRunUnit(readerOf(unit), status);
	return read.isOk() ? passesOfUnit(read.value, new Set(candidates)) : [];
}

describe("readRunUnit and passesOfUnit", () => {
	test("a failed file and a passed file in one run: only the passed one is recorded", () => {
		const unit = buildUnit([
			{ file: "a.test.ts", ranFiles: ["src/a.ts"] },
			{ file: "b.test.ts", outcome: "failed", ranFiles: ["src/b.ts"] },
		]);
		const passes = passesFor(unit, 1, ["a.test.ts", "b.test.ts"]);
		expect(passes).toEqual([
			{ testFile: "a.test.ts", ranFiles: ["src/a.ts"] },
		]);
	});

	test("a run that crashed or was killed yields no passes", () => {
		const unit = buildUnit([{ file: "a.test.ts", ranFiles: ["src/a.ts"] }]);
		expect(passesFor(unit, null, ["a.test.ts"])).toEqual([]);
		expect(passesFor(unit, 2, ["a.test.ts"])).toEqual([]);
	});

	test("a unit whose exit code differs from DONE is damaged", () => {
		const unit = buildUnit([{ file: "a.test.ts", ranFiles: ["src/a.ts"] }]);
		expect(passesFor(unit, 1, ["a.test.ts"])).toEqual([]);
	});

	test("a missing DONE file yields no passes", () => {
		const unit = buildUnit([{ file: "a.test.ts", ranFiles: ["src/a.ts"] }]);
		unit.delete("DONE");
		expect(passesFor(unit, 0, ["a.test.ts"])).toEqual([]);
	});

	test("an event file that no longer matches DONE is damaged", () => {
		const unit = buildUnit([{ file: "a.test.ts", ranFiles: ["src/a.ts"] }]);
		unit.set(
			"events.jsonl",
			`${unit.get("events.jsonl") ?? ""}{"t":"file_end"}\n`
		);
		expect(passesFor(unit, 0, ["a.test.ts"])).toEqual([]);
	});

	test("a coverage file that does not match its event is damaged", () => {
		const unit = buildUnit([{ file: "a.test.ts", ranFiles: ["src/a.ts"] }]);
		unit.set(
			"coverage/0.json",
			'{"file":"a.test.ts","project":"shared","scripts":[]}'
		);
		expect(passesFor(unit, 0, ["a.test.ts"])).toEqual([]);
	});

	test("a missing coverage file is damaged", () => {
		const unit = buildUnit([{ file: "a.test.ts", ranFiles: ["src/a.ts"] }]);
		unit.delete("coverage/0.json");
		expect(passesFor(unit, 0, ["a.test.ts"])).toEqual([]);
	});

	test("a file without a coverage entry is not recorded", () => {
		const unit = buildUnit([{ file: "a.test.ts", withoutCoverage: true }]);
		expect(passesFor(unit, 0, ["a.test.ts"])).toEqual([]);
	});

	test("a file in two projects passes only when both passed", () => {
		const bothPassed = buildUnit([
			{ file: "a.test.ts", project: "shared", ranFiles: ["src/a.ts"] },
			{ file: "a.test.ts", project: "isolated", ranFiles: ["src/x.ts"] },
		]);
		expect(passesFor(bothPassed, 0, ["a.test.ts"])).toEqual([
			{ testFile: "a.test.ts", ranFiles: ["src/a.ts", "src/x.ts"] },
		]);
		const oneFailed = buildUnit([
			{ file: "a.test.ts", project: "shared", ranFiles: ["src/a.ts"] },
			{
				file: "a.test.ts",
				project: "isolated",
				outcome: "failed",
				ranFiles: ["src/x.ts"],
			},
		]);
		expect(passesFor(oneFailed, 1, ["a.test.ts"])).toEqual([]);
	});

	test("only candidates are returned", () => {
		const unit = buildUnit([{ file: "a.test.ts", ranFiles: ["src/a.ts"] }]);
		expect(passesFor(unit, 0, ["other.test.ts"])).toEqual([]);
	});
});

describe("passesOfBunReport", () => {
	test("a file whose suite has no failure passes; a failing file does not", () => {
		const xml = bunReport(
			[bunSuite("a.test.ts", 0), bunSuite("b.test.ts", 1)].join("\n")
		);
		expect(passesOfBunReport(xml, 1, ["a.test.ts", "b.test.ts"])).toEqual([
			{ testFile: "a.test.ts", ranFiles: [] },
		]);
	});

	test("a file without a suite, a cut-off report or a crash gives no pass", () => {
		const xml = bunReport(bunSuite("a.test.ts", 0));
		expect(passesOfBunReport(xml, 0, ["missing.test.ts"])).toEqual([]);
		expect(passesOfBunReport(xml.slice(0, 40), 0, ["a.test.ts"])).toEqual(
			[]
		);
		expect(passesOfBunReport(xml, null, ["a.test.ts"])).toEqual([]);
		expect(passesOfBunReport(undefined, 0, ["a.test.ts"])).toEqual([]);
	});
});

describe("selectFiles", () => {
	test("a trusted record skips the files that passed", () => {
		expect(
			selectFiles(["a.test.ts", "b.test.ts"], {
				checkAll: false,
				trusted: true,
				hasPassed: onlyBPassed,
			})
		).toEqual({ run: ["a.test.ts"], skipped: ["b.test.ts"] });
	});

	test("CHECK_ALL ignores the record", () => {
		expect(
			selectFiles(["a.test.ts", "b.test.ts"], {
				checkAll: true,
				trusted: true,
				hasPassed: onlyBPassed,
			})
		).toEqual({ run: ["a.test.ts", "b.test.ts"], skipped: [] });
	});

	test("an untrusted package runs every candidate", () => {
		expect(
			selectFiles(["a.test.ts", "b.test.ts"], {
				checkAll: false,
				trusted: false,
				hasPassed: onlyBPassed,
			})
		).toEqual({ run: ["a.test.ts", "b.test.ts"], skipped: [] });
	});

	test("a full package with every file passed runs nothing", () => {
		const files = ["a.test.ts", "b.test.ts"];
		expect(
			selectFiles(files, {
				checkAll: false,
				trusted: true,
				hasPassed: () => true,
			})
		).toEqual({ run: [], skipped: files });
	});
});

describe("chunkArguments", () => {
	test("keeps every chunk within the budget and loses no file", () => {
		const files = Array.from(
			{ length: 2000 },
			(_, index) => `src/some/long/path/file-${index}.test.ts`
		);
		const chunks = chunkArguments(files, 64 * 1024);
		expect(chunks.length).toBeGreaterThan(1);
		for (const chunk of chunks) {
			expect(
				chunk.reduce((total, file) => total + file.length + 1, 0)
			).toBeLessThanOrEqual(64 * 1024);
		}
		expect(chunks.flat()).toEqual(files);
	});

	test("a file longer than the budget gets a chunk of its own", () => {
		expect(chunkArguments(["x".repeat(20), "y"], 10)).toEqual([
			["x".repeat(20)],
			["y"],
		]);
	});
});

async function slowFirstSpawn(command: CommandSpec): Promise<CommandOutcome> {
	if (command.name === "slow") {
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	return {
		status: 0,
		signal: null,
		error: undefined,
		output: `${command.name}\n`,
		milliseconds: 1,
	};
}

describe("runReadOnlySteps", () => {
	test("starts every step at once, prints each output whole in declaration order, and lets a failure not hide the others", async () => {
		const printed: string[] = [];
		let started = 0;
		let startedWhenFirstEnded = -1;
		const delays: Record<string, number> = {
			first: 30,
			second: 5,
			third: 10,
		};
		async function spawn(command: CommandSpec): Promise<CommandOutcome> {
			started += 1;
			await new Promise((resolve) =>
				setTimeout(resolve, delays[command.name] ?? 0)
			);
			if (startedWhenFirstEnded === -1) startedWhenFirstEnded = started;
			return {
				status: command.name === "second" ? 1 : 0,
				signal: null,
				error: undefined,
				output: `${command.name} line 1\n${command.name} line 2\n`,
				milliseconds: 1,
			};
		}
		const outcomes = await runReadOnlySteps(
			[stepSpec("first"), stepSpec("second"), stepSpec("third")],
			spawn,
			(text) => printed.push(text)
		);
		expect(startedWhenFirstEnded).toBe(3);
		expect(outcomes.map((outcome) => outcome.status)).toEqual([0, 1, 0]);
		expect(printed.length).toBe(3);
		expect(printed[0]).toContain("first line 1\nfirst line 2");
		expect(printed[1]).toContain("second line 1\nsecond line 2");
		expect(printed[1]).toContain("check:affected: second failed (exit 1)");
		expect(printed[2]).toContain("third line 2");
		for (const text of printed) {
			expect(text.match(/line 1/g)?.length).toBe(1);
		}
	});

	test("a step that waits for an earlier one is printed after it, never mixed", async () => {
		const printed: string[] = [];
		await runReadOnlySteps(
			[stepSpec("slow"), stepSpec("fast")],
			slowFirstSpawn,
			(text) => printed.push(text)
		);
		expect(printed.map((text) => text.split("\n")[1])).toEqual([
			"slow",
			"fast",
		]);
	});
});

type Recorded = { snapshots: string[][]; recorded: PassRun[][] };

function fakeRecord(passed: Set<string>): {
	port: NonNullable<JobDependencies["record"]>;
	seen: Recorded;
} {
	const seen: Recorded = { snapshots: [], recorded: [] };
	return {
		seen,
		port: {
			hasPassed: (file) => passed.has(file),
			snapshot: (files) => {
				seen.snapshots.push([...files]);
			},
			record: (passes) => {
				seen.recorded.push([...passes]);
			},
			needsRunList: () => false,
		},
	};
}

function jobWith(
	candidates: string[],
	unitFor: (files: string[]) => Map<string, string>,
	cleanups: string[]
): SelectedJob {
	return {
		kind: "selected",
		name: "tests (fake)",
		candidates,
		trusted: true,
		canListFiles: false,
		prepare(files: string[]): PreparedRun {
			const unit = unitFor(files);
			return {
				spec: {
					name: "fake",
					command: "true",
					args: files,
					cwd: "/",
					capture: false,
				},
				passesOf: (outcome) => passesFor(unit, outcome.status, files),
				cleanup: () => {
					cleanups.push(files.join(","));
				},
			};
		},
	};
}

function outcomeWith(
	status: number | null,
	signal: string | null = null
): CommandOutcome {
	return { status, signal, error: undefined, output: "", milliseconds: 1 };
}

describe("runSelectedJob", () => {
	test("a failed run records nothing, so the files that passed run again next time", async () => {
		const { port, seen } = fakeRecord(new Set(["b.test.ts"]));
		const cleanups: string[] = [];
		const job = jobWith(
			["a.test.ts", "b.test.ts", "c.test.ts"],
			() =>
				buildUnit([
					{ file: "a.test.ts", ranFiles: ["src/a.ts"] },
					{
						file: "c.test.ts",
						outcome: "failed",
						ranFiles: ["src/c.ts"],
					},
				]),
			cleanups
		);
		const deps: JobDependencies = {
			spawn: () => Promise.resolve(outcomeWith(1)),
			record: port,
			checkAll: false,
			isAborted: () => false,
			print: discardOutput,
		};
		const result = await runSelectedJob(job, deps);
		expect(result).toMatchObject({ ran: 2, skipped: 1, failed: true });
		expect(seen.snapshots).toEqual([["a.test.ts", "c.test.ts"]]);
		expect(seen.recorded).toEqual([[]]);
		expect(cleanups.length).toBe(1);
	});

	test("a run that exits 1 with every event passed records nothing: an unhandled error in a file that passed", async () => {
		const { port, seen } = fakeRecord(new Set());
		const job = jobWith(
			["late.test.ts"],
			() =>
				buildUnit(
					[{ file: "late.test.ts", ranFiles: ["src/late.ts"] }],
					{ exitCode: 1 }
				),
			[]
		);
		const deps: JobDependencies = {
			spawn: () => Promise.resolve(outcomeWith(1)),
			record: port,
			checkAll: false,
			isAborted: () => false,
			print: discardOutput,
		};
		const result = await runSelectedJob(job, deps);
		expect(result).toMatchObject({ ran: 1, skipped: 0, failed: true });
		expect(seen.recorded).toEqual([[]]);
	});

	test("a run that exits 1 with a bun report that passes every file records nothing", async () => {
		const { port, seen } = fakeRecord(new Set());
		const job: SelectedJob = {
			kind: "selected",
			name: "tests (fake bun)",
			candidates: ["b.test.ts"],
			trusted: true,
			canListFiles: false,
			prepare(): PreparedRun {
				return {
					spec: {
						name: "fake",
						command: "true",
						args: [],
						cwd: "/",
						capture: false,
					},
					passesOf: (outcome) =>
						passesOfBunReport(
							bunReport(bunSuite("b.test.ts", 0)),
							outcome.status,
							["b.test.ts"]
						),
					cleanup: discardOutput,
				};
			},
		};
		const deps: JobDependencies = {
			spawn: () => Promise.resolve(outcomeWith(1)),
			record: port,
			checkAll: false,
			isAborted: () => false,
			print: discardOutput,
		};
		await runSelectedJob(job, deps);
		expect(seen.recorded).toEqual([[]]);
	});

	test("an interrupt records nothing", async () => {
		const { port, seen } = fakeRecord(new Set());
		let wasInterrupted = false;
		const job = jobWith(
			["a.test.ts"],
			() => buildUnit([{ file: "a.test.ts", ranFiles: [] }]),
			[]
		);
		const deps: JobDependencies = {
			spawn: () => {
				wasInterrupted = true;
				return Promise.resolve(outcomeWith(0));
			},
			record: port,
			checkAll: false,
			isAborted: () => wasInterrupted,
			print: discardOutput,
		};
		await runSelectedJob(job, deps);
		expect(seen.recorded).toEqual([]);
	});

	test("a signalled run records nothing and still removes its directory", async () => {
		const { port, seen } = fakeRecord(new Set());
		const cleanups: string[] = [];
		const job = jobWith(
			["a.test.ts"],
			() => buildUnit([{ file: "a.test.ts", ranFiles: [] }]),
			cleanups
		);
		const deps: JobDependencies = {
			spawn: () => Promise.resolve(outcomeWith(null, "SIGKILL")),
			record: port,
			checkAll: false,
			isAborted: () => false,
			print: discardOutput,
		};
		const result = await runSelectedJob(job, deps);
		expect(result.failed).toBe(true);
		expect(seen.recorded).toEqual([[]]);
		expect(cleanups.length).toBe(1);
	});

	test("CHECK_ALL runs every candidate and still records", async () => {
		const { port, seen } = fakeRecord(new Set(["a.test.ts"]));
		const job = jobWith(
			["a.test.ts"],
			() => buildUnit([{ file: "a.test.ts", ranFiles: [] }]),
			[]
		);
		const deps: JobDependencies = {
			spawn: () => Promise.resolve(outcomeWith(0)),
			record: port,
			checkAll: true,
			isAborted: () => false,
			print: discardOutput,
		};
		const result = await runSelectedJob(job, deps);
		expect(result).toMatchObject({ ran: 1, skipped: 0 });
		expect(seen.recorded).toEqual([
			[{ testFile: "a.test.ts", ranFiles: [] }],
		]);
	});

	test("a very long list runs in several commands, each within the argument budget", async () => {
		const files = Array.from(
			{ length: 2000 },
			(_, index) => `src/some/long/path/file-${index}.test.ts`
		);
		const lengths: number[] = [];
		const job = jobWith(files, () => new Map(), []);
		const deps: JobDependencies = {
			spawn: (spec) => {
				lengths.push(
					spec.args.reduce(
						(total, argument) => total + argument.length + 1,
						0
					)
				);
				return Promise.resolve(outcomeWith(0));
			},
			record: undefined,
			checkAll: false,
			isAborted: () => false,
			print: discardOutput,
		};
		const result = await runSelectedJob(job, deps);
		expect(lengths.length).toBeGreaterThan(1);
		expect(Math.max(...lengths)).toBeLessThanOrEqual(64 * 1024);
		expect(result.ran).toBe(2000);
	});
});

describe("runPlainJob", () => {
	test("runs the command and reports its failure", async () => {
		const result = await runPlainJob(
			{
				kind: "plain",
				name: "tests (plain)",
				spec: {
					name: "tests (plain)",
					command: "true",
					args: [],
					cwd: "/",
					capture: false,
				},
			},
			{
				spawn: () => Promise.resolve(outcomeWith(1)),
				record: undefined,
				checkAll: false,
				isAborted: () => false,
				print: discardOutput,
			}
		);
		expect(result).toMatchObject({ ran: 0, skipped: 0, failed: true });
	});
});

describe("summaryLines", () => {
	test("says when nothing had to run", () => {
		const lines = summaryLines({
			steps: [{ name: "lint", milliseconds: 1500 }],
			filesRun: 0,
			filesSkipped: 12,
			aborted: false,
		});
		expect(lines[0]).toBe(
			"check:affected: nothing had to run: all 12 affected test file(s) passed before"
		);
		expect(lines[1]).toBe("check:affected: time: lint 1.5 s");
	});

	test("counts files run and skipped; reports an interrupt", () => {
		const lines = summaryLines({
			steps: [],
			filesRun: 3,
			filesSkipped: 9,
			aborted: true,
		});
		expect(lines[0]).toBe(
			"check:affected: 3 test file(s) run, 9 skipped as already passed"
		);
		expect(lines).toContain(
			"check:affected: interrupted, nothing recorded"
		);
	});
});

describe("the real pass record, with a file edited during the run", () => {
	const files = {
		"node_modules/.bun/one@1.0.0/package.json": "{}\n",
		"scripts/one.test.ts":
			'import { one } from "./one.ts";\nexport { one };\n',
		"scripts/one.ts": "export const one = 1;\n",
	};

	test("a pass is recorded when nothing changed during the run", () => {
		const root = fixture(files);
		const record = recordFor(root);
		record.snapshot(["scripts/one.test.ts"]);
		record.record([{ testFile: "scripts/one.test.ts", ranFiles: [] }]);
		expect(recordFor(root).hasPassed("scripts/one.test.ts")).toBe(true);
	});

	test("a file edited and put back during the run is not recorded: its change time moved", () => {
		const root = fixture(files);
		const record = recordFor(root);
		record.snapshot(["scripts/one.test.ts"]);
		// The file system's change time has a coarse tick: wait past it, so the edit moves it.
		Bun.sleepSync(TICK_MS);
		writeFileSync(
			path.join(root, "scripts/one.ts"),
			"export const one = 2;\n",
			"utf8"
		);
		writeFileSync(
			path.join(root, "scripts/one.ts"),
			"export const one = 1;\n",
			"utf8"
		);
		record.record([{ testFile: "scripts/one.test.ts", ranFiles: [] }]);
		expect(recordFor(root).hasPassed("scripts/one.test.ts")).toBe(false);
	});

	test("a file edited during the run is not recorded", () => {
		const root = fixture(files);
		const record = recordFor(root);
		record.snapshot(["scripts/one.test.ts"]);
		writeFileSync(
			path.join(root, "scripts/one.ts"),
			"export const one = 2;\n",
			"utf8"
		);
		record.record([{ testFile: "scripts/one.test.ts", ranFiles: [] }]);
		expect(recordFor(root).hasPassed("scripts/one.test.ts")).toBe(false);
	});
});

async function groupsFor(count: number): Promise<[number, boolean][]> {
	const groups: [number, boolean][] = [];
	const globTests = Array.from(
		{ length: count },
		(_item, index) => `g${index}.test.ts`
	);
	await runSelectedJob(
		{
			kind: "selected",
			name: "tests (fake)",
			candidates: ["plain.test.ts", ...globTests],
			trusted: true,
			canListFiles: true,
			prepare(files: string[], hasRunList: boolean): PreparedRun {
				groups.push([files.length, hasRunList]);
				return {
					spec: {
						name: "fake",
						command: "true",
						args: files,
						cwd: "/",
						capture: false,
					},
					passesOf: () => [],
					cleanup: () => {},
				};
			},
		},
		{
			spawn: () => Promise.resolve(outcomeWith(0)),
			record: {
				hasPassed: () => false,
				snapshot: () => {},
				record: () => {},
				needsRunList: (file) => file.startsWith("g"),
			},
			checkAll: false,
			isAborted: () => false,
			print: () => {},
		}
	);
	return groups;
}

describe("runSelectedJob: the list of files that a run loaded costs time", () => {
	test("a few glob tests run plainly, in one run with the others", async () => {
		expect(await groupsFor(RUN_LIST_MINIMUM - 1)).toEqual([
			[RUN_LIST_MINIMUM, false],
		]);
	});

	test("many glob tests run on their own, with the list", async () => {
		expect(await groupsFor(RUN_LIST_MINIMUM)).toEqual([
			[1, false],
			[RUN_LIST_MINIMUM, true],
		]);
	});
});
