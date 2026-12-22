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
	type PlainJob,
	type PreparedRun,
	planSelectedJob,
	runAffectedChecks,
	runPlainJob,
	runReadOnlySteps,
	runSelectedJob,
	type SelectedJob,
	selectFiles,
	summaryLines,
	type TestJob,
} from "./run.ts";
import {
	passesOfBunReport,
	passesOfUsedFiles,
	PARSE_FAILURE_FILE,
	passedFilesOfFailedRun,
	ranFileCountOf,
	usedFileName,
} from "./runUnit.ts";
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

type FileSpec = {
	file: string;
	ranFiles?: string[];
	/** The list is not written: the run gave no list for this file. */
	withoutList?: boolean;
	/** The list is written, but it is not JSON. */
	damaged?: boolean;
};

/** The used-file lists of a run directory, as the plugin writes them. */
function buildUnit(
	files: FileSpec[],
	options: { parseFailure?: boolean } = {}
): Map<string, string> {
	const lists = new Map<string, string>();
	for (const spec of files) {
		if (spec.withoutList === true) continue;
		const body =
			spec.damaged === true
				? "{not json"
				: JSON.stringify({
						file: spec.file,
						used: spec.ranFiles ?? [],
						asked: [],
					});
		lists.set(usedFileName(spec.file), body);
	}
	if (options.parseFailure === true) {
		lists.set(PARSE_FAILURE_FILE, "src/bad.ts: Parse failed\n");
	}
	return lists;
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
	return status === 0 ? passesOfUsedFiles(readerOf(unit), candidates) : [];
}

describe("passesOfUsedFiles", () => {
	test("each candidate gets the files its test used, sorted and without repeats", () => {
		const unit = buildUnit([
			{
				file: "a.test.ts",
				ranFiles: ["src/b.ts", "src/a.ts", "src/a.ts"],
			},
		]);
		expect(passesFor(unit, 0, ["a.test.ts"])).toMatchObject([
			{ testFile: "a.test.ts", ranFiles: ["src/a.ts", "src/b.ts"] },
		]);
	});

	test("a run that exits 1 or was killed yields no passes", () => {
		const unit = buildUnit([{ file: "a.test.ts", ranFiles: ["src/a.ts"] }]);
		expect(passesFor(unit, 1, ["a.test.ts"])).toEqual([]);
		expect(passesFor(unit, null, ["a.test.ts"])).toEqual([]);
		expect(passesFor(unit, 2, ["a.test.ts"])).toEqual([]);
	});

	test("a file without a list is no pass: every file that ran wrote one", () => {
		const unit = buildUnit([
			{ file: "a.test.ts", withoutList: true },
			{ file: "b.test.ts", ranFiles: ["src/b.ts"] },
		]);
		expect(
			passesFor(unit, 0, ["a.test.ts", "b.test.ts"]).map(
				(pass) => pass.testFile
			)
		).toEqual(["b.test.ts"]);
	});

	test("a damaged list is no pass", () => {
		const unit = buildUnit([{ file: "a.test.ts", damaged: true }]);
		expect(passesFor(unit, 0, ["a.test.ts"])).toEqual([]);
	});

	test("the files of which a function ran come with the list; without them every file is hashed whole", () => {
		const withFunctions = new Map([
			[
				usedFileName("a.test.ts"),
				JSON.stringify({
					file: "a.test.ts",
					used: ["src/b.ts", "src/a.ts"],
					asked: [],
					ran: ["src/a.ts", "src/a.ts"],
				}),
			],
		]);
		expect(passesFor(withFunctions, 0, ["a.test.ts"])).toMatchObject([
			{
				testFile: "a.test.ts",
				ranFiles: ["src/a.ts", "src/b.ts"],
				ranFunctions: ["src/a.ts"],
			},
		]);
		const notAList = new Map([
			[
				usedFileName("a.test.ts"),
				JSON.stringify({
					file: "a.test.ts",
					used: ["src/a.ts"],
					asked: [],
					ran: "src/a.ts",
				}),
			],
		]);
		const [pass] = passesFor(notAList, 0, ["a.test.ts"]);
		expect(pass.ranFiles).toEqual(["src/a.ts"]);
		expect(pass.ranFunctions).toBeUndefined();
	});

	test("a list that names another test file is damaged", () => {
		const unit = buildUnit([{ file: "b.test.ts", ranFiles: ["src/b.ts"] }]);
		unit.set(
			usedFileName("a.test.ts"),
			JSON.stringify({ file: "b.test.ts", used: ["src/b.ts"] })
		);
		expect(passesFor(unit, 0, ["a.test.ts"])).toEqual([]);
	});

	test("a file that an import() asked for is an input, but not one that carried a marker", () => {
		const unit = new Map([
			[
				usedFileName("a.test.ts"),
				JSON.stringify({
					file: "a.test.ts",
					used: ["src/a.ts"],
					ran: [],
					asked: ["src/page.ts"],
				}),
			],
		]);
		const [pass] = passesFor(unit, 0, ["a.test.ts"]);
		expect(pass.ranFiles).toEqual(["src/a.ts", "src/page.ts"]);
		expect([...(pass.seenFiles ?? [])]).toEqual(["src/a.ts"]);
	});

	test("a run with a parse failure gives no list to any file", () => {
		const unit = buildUnit(
			[
				{ file: "a.test.ts", ranFiles: ["src/a.ts"] },
				{ file: "b.test.ts", ranFiles: ["src/b.ts"] },
			],
			{ parseFailure: true }
		);
		expect(passesFor(unit, 0, ["a.test.ts", "b.test.ts"])).toEqual([
			{ testFile: "a.test.ts", ranFiles: undefined },
			{ testFile: "b.test.ts", ranFiles: undefined },
		]);
	});

	test("only candidates are returned", () => {
		const unit = buildUnit([{ file: "a.test.ts", ranFiles: ["src/a.ts"] }]);
		expect(passesFor(unit, 0, ["other.test.ts"])).toEqual([]);
	});

	test("the name of a list is the hash of the test file's repository path", () => {
		expect(usedFileName("a.test.ts")).toBe(
			`${createHash("sha256").update("a.test.ts").digest("hex")}.json`
		);
	});
});

describe("passesOfBunReport", () => {
	test("a file whose suite has no failure passes; a failing file does not", () => {
		const xml = bunReport(
			[bunSuite("a.test.ts", 0), bunSuite("b.test.ts", 1)].join("\n")
		);
		expect(passesOfBunReport(xml, 1, ["a.test.ts", "b.test.ts"])).toEqual([
			{ testFile: "a.test.ts", ranFiles: undefined },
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
	test("no group holds more files than the maximum", () => {
		expect(chunkArguments(["a", "b", "c"], 100, 2)).toEqual([
			["a", "b"],
			["c"],
		]);
	});

	test("keeps every chunk within the budget and loses no file", () => {
		const files = Array.from(
			{ length: 2000 },
			(_, index) => `src/some/long/path/file-${index}.test.ts`
		);
		const chunks = chunkArguments(files, 64 * 1024, files.length);
		expect(chunks.length).toBeGreaterThan(1);
		for (const chunk of chunks) {
			expect(
				chunk.reduce((total, file) => total + file.length + 1, 0)
			).toBeLessThanOrEqual(64 * 1024);
		}
		expect(chunks.flat()).toEqual(files);
	});

	test("a file longer than the budget gets a chunk of its own", () => {
		expect(chunkArguments(["x".repeat(20), "y"], 10, 2)).toEqual([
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
		canRunBeside: false,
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
	test("a failed run fails the job, and the job decides which passes it still vouches for", async () => {
		const { port, seen } = fakeRecord(new Set(["b.test.ts"]));
		const cleanups: string[] = [];
		const job = jobWith(
			["a.test.ts", "b.test.ts", "c.test.ts"],
			() =>
				buildUnit([
					{ file: "a.test.ts", ranFiles: ["src/a.ts"] },
					{
						file: "c.test.ts",
						ranFiles: ["src/c.ts"],
					},
				]),
			cleanups
		);
		// This job vouches for the files that passed, also when the run failed.
		const vouching: SelectedJob = {
			...job,
			prepare: (files) => {
				const prepared = job.prepare(files);
				return {
					...prepared,
					passesOf: (outcome) =>
						prepared.passesOf({ ...outcome, status: 0 }),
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
		const result = await runSelectedJob(
			planSelectedJob(vouching, deps),
			deps
		);
		expect(result).toMatchObject({ ran: 2, skipped: 1, failed: true });
		expect(seen.snapshots).toEqual([["a.test.ts", "c.test.ts"]]);
		expect(seen.recorded.flat().map((pass) => pass.testFile)).toEqual([
			"a.test.ts",
			"c.test.ts",
		]);
		expect(cleanups.length).toBe(1);
	});

	test("an interrupt keeps the passes of the runs that ended before it", async () => {
		const { port, seen } = fakeRecord(new Set());
		const files = Array.from(
			{ length: 400 },
			(_, index) => `${String(index)}.test.ts`
		);
		let runs = 0;
		const job = jobWith(
			files,
			() => buildUnit(files.map((file) => ({ file, ranFiles: [] }))),
			[]
		);
		const deps: JobDependencies = {
			spawn: () => {
				runs += 1;
				return Promise.resolve(outcomeWith(0));
			},
			record: port,
			checkAll: false,
			isAborted: () => runs >= 2,
			print: discardOutput,
		};
		await runSelectedJob(planSelectedJob(job, deps), deps);
		expect(runs).toBe(2);
		expect(seen.snapshots.map((snapshot) => snapshot.length)).toEqual([
			150, 150,
		]);
		expect(seen.recorded.length).toBe(1);
	});

	test("an interrupt records nothing of the run that it stops", async () => {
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
		await runSelectedJob(planSelectedJob(job, deps), deps);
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
		const result = await runSelectedJob(planSelectedJob(job, deps), deps);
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
		const result = await runSelectedJob(planSelectedJob(job, deps), deps);
		expect(result).toMatchObject({ ran: 1, skipped: 0 });
		expect(seen.recorded).toMatchObject([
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
		const result = await runSelectedJob(planSelectedJob(job, deps), deps);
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
			"check:affected: interrupted; the passes of the runs that ended are kept"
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

/** A selected job that needs no record: every run that exits 0 passes. */
function fakeJob(
	name: string,
	files: string[],
	canRunBeside: boolean
): SelectedJob {
	return {
		kind: "selected",
		name,
		candidates: files,
		trusted: true,
		canRunBeside,
		prepare(chunk: string[]): PreparedRun {
			return {
				spec: {
					name,
					command: "fake",
					args: chunk,
					cwd: "/",
					capture: false,
				},
				passesOf: () => [],
				cleanup: discardOutput,
			};
		},
	};
}

/** Counts the commands running at once and logs each start and end. */
function fakeSpawn(options: {
	delays?: Record<string, number>;
	failing?: string[];
	onStart?: (name: string) => void;
}) {
	const log: string[] = [];
	let running = 0;
	let peak = 0;
	async function spawn(spec: CommandSpec): Promise<CommandOutcome> {
		log.push(`start ${spec.name} capture=${spec.capture}`);
		running += 1;
		peak = Math.max(peak, running);
		options.onStart?.(spec.name);
		await Bun.sleep(options.delays?.[spec.name] ?? 0);
		running -= 1;
		log.push(`end ${spec.name}`);
		const isFailing = options.failing?.includes(spec.name) ?? false;
		return {
			status: isFailing ? 1 : 0,
			signal: null,
			error: undefined,
			output: `${spec.name} output\n`,
			milliseconds: 1,
		};
	}
	return { spawn, log, peak: () => peak };
}

function runChecks(input: {
	steps?: CommandSpec[];
	jobs: TestJob[];
	fake: ReturnType<typeof fakeSpawn>;
	isAborted?: () => boolean;
	finish?: () => void;
}): {
	result: Promise<Awaited<ReturnType<typeof runAffectedChecks>>>;
	printed: string[];
} {
	const printed: string[] = [];
	const result = runAffectedChecks({
		steps: input.steps ?? [],
		plan: () => {
			input.fake.log.push("plan");
			return Promise.resolve({
				record: undefined,
				jobs: input.jobs,
				...(input.finish ? { finish: input.finish } : {}),
			});
		},
		spawn: input.fake.spawn,
		print: (text) => printed.push(text),
		checkAll: false,
		isAborted: input.isAborted ?? (() => false),
	});
	return { result, printed };
}

function indexIn(log: string[], text: string): number {
	return log.indexOf(text);
}

const FIVE = ["a.test.ts", "b.test.ts", "c.test.ts", "d.test.ts", "e.test.ts"];
const TWO = ["x.test.ts", "y.test.ts"];

describe("runAffectedChecks: the order of the steps, the planning and the tests", () => {
	test("the steps start before planning, and a job that may write starts after they have ended", async () => {
		const fake = fakeSpawn({ delays: { lint: 20 } });
		const { result } = runChecks({
			steps: [stepSpec("lint")],
			jobs: [fakeJob("tests (a)", ["a.test.ts"], false)],
			fake,
		});
		await result;
		expect(indexIn(fake.log, "start lint capture=true")).toBeLessThan(
			indexIn(fake.log, "plan")
		);
		expect(indexIn(fake.log, "end lint")).toBeLessThan(
			indexIn(fake.log, "start tests (a) capture=true")
		);
	});

	test("when planning throws, the started steps are awaited first and the error comes out", async () => {
		const fake = fakeSpawn({ delays: { lint: 10 } });
		const result = runAffectedChecks({
			steps: [stepSpec("lint")],
			plan: () => Promise.reject(new Error("boom")),
			spawn: fake.spawn,
			print: discardOutput,
			checkAll: false,
			isAborted: () => false,
		});
		const error = await result.catch((failure: unknown) => failure);
		expect(error).toEqual(new Error("boom"));
		expect(fake.log).toContain("end lint");
	});

	test("a small job overlaps the big one, and its output is one block", async () => {
		const fake = fakeSpawn({
			delays: { "tests (big)": 30, "tests (small)": 10 },
		});
		const { result, printed } = runChecks({
			jobs: [
				fakeJob("tests (big)", FIVE, true),
				fakeJob("tests (small)", TWO, true),
			],
			fake,
		});
		await result;
		expect(fake.peak()).toBe(2);
		expect(fake.log).toContain("start tests (small) capture=true");
		expect(fake.log).toContain("start tests (big) capture=true");
		expect(
			printed.filter((text) => text.includes("tests (small) output"))
				.length
		).toBe(1);
		expect(
			printed.filter((text) => text.includes("── tests (small) ·")).length
		).toBe(1);
	});

	test("a failing small job fails its result, and the run reports it", async () => {
		const fake = fakeSpawn({ failing: ["tests (small)"] });
		const { result } = runChecks({
			jobs: [
				fakeJob("tests (big)", FIVE, true),
				fakeJob("tests (small)", TWO, true),
			],
			fake,
		});
		const { results } = await result;
		expect(
			results.find((item) => item.name === "tests (small)")?.failed
		).toBe(true);
		expect(
			results.find((item) => item.name === "tests (big)")?.failed
		).toBe(false);
	});

	test("a job that may write into src/ runs alone, after the lanes and the steps", async () => {
		const fake = fakeSpawn({
			delays: { lint: 40, "tests (big)": 10, "tests (small)": 5 },
		});
		const { result } = runChecks({
			steps: [stepSpec("lint")],
			jobs: [
				fakeJob("tests (writer)", FIVE, false),
				fakeJob("tests (big)", FIVE, true),
				fakeJob("tests (small)", TWO, true),
			],
			fake,
		});
		await result;
		const writerStart = fake.log.indexOf(
			"start tests (writer) capture=true"
		);
		for (const end of [
			"end lint",
			"end tests (big)",
			"end tests (small)",
		]) {
			expect(fake.log).toContain(end);
			expect(writerStart).toBeGreaterThan(fake.log.indexOf(end));
		}
	});

	test("a job that writes nothing starts before the read-only steps have ended", async () => {
		const fake = fakeSpawn({ delays: { lint: 40, "tests (big)": 5 } });
		const { result } = runChecks({
			steps: [stepSpec("lint")],
			jobs: [fakeJob("tests (big)", FIVE, true)],
			fake,
		});
		await result;
		expect(fake.log).toContain("start tests (big) capture=true");
		expect(fake.log.indexOf("start tests (big) capture=true")).toBeLessThan(
			fake.log.indexOf("end lint")
		);
	});

	test("an error in one lane comes out after the other lane has ended", async () => {
		const fake = fakeSpawn({ delays: { "tests (big)": 30 } });
		const broken: SelectedJob = {
			...fakeJob("tests (small)", TWO, true),
			prepare: () => {
				throw new Error("no room for the run directory");
			},
		};
		const { result } = runChecks({
			jobs: [fakeJob("tests (big)", FIVE, true), broken],
			fake,
		});
		const message = await result.then(
			() => "no error",
			(error: unknown) => String(error)
		);
		expect(message).toContain("no room for the run directory");
		expect(fake.log).toContain("end tests (big)");
	});

	test("a job of more than four files is never small, even when it can share a lane", async () => {
		const fake = fakeSpawn({ delays: { "tests (first)": 20 } });
		const { result } = runChecks({
			jobs: [
				fakeJob("tests (first)", FIVE, true),
				fakeJob("tests (second)", FIVE, true),
			],
			fake,
		});
		await result;
		expect(fake.peak()).toBe(1);
	});

	test("results come in the order of the jobs, whichever lane ended first", async () => {
		const plain: PlainJob = {
			kind: "plain",
			name: "plain",
			spec: stepSpec("plain"),
		};
		const fake = fakeSpawn({
			delays: { "tests (small)": 1, "tests (big)": 20 },
		});
		const { result } = runChecks({
			jobs: [
				fakeJob("tests (small)", TWO, true),
				fakeJob("tests (big)", FIVE, true),
				plain,
			],
			fake,
		});
		const { results } = await result;
		expect(results.map((item) => item.name)).toEqual([
			"tests (small)",
			"tests (big)",
			"plain",
		]);
	});

	test("an interrupt stops both lanes: no job starts after it", async () => {
		let hasAborted = false;
		const fake = fakeSpawn({
			delays: { "tests (big)": 20, "tests (small)": 5 },
			onStart: (name) => {
				if (name === "tests (small)") hasAborted = true;
			},
		});
		const { result } = runChecks({
			jobs: [
				fakeJob("tests (big)", FIVE, true),
				fakeJob("tests (after)", FIVE, true),
				fakeJob("tests (small)", TWO, true),
			],
			fake,
			isAborted: () => hasAborted,
		});
		const { results } = await result;
		expect(fake.log).not.toContain("start tests (after) capture=true");
		expect(results.map((item) => item.name)).not.toContain("tests (after)");
	});

	test("finish runs after the tests when nothing was interrupted", async () => {
		const fake = fakeSpawn({});
		let finished = 0;
		const { result } = runChecks({
			jobs: [fakeJob("tests (a)", ["a.test.ts"], false)],
			fake,
			finish: () => {
				finished += 1;
			},
		});
		await result;
		expect(finished).toBe(1);
	});
});

describe("planSelectedJob", () => {
	test("leaves out the files that passed and keeps the others, in order", () => {
		const { port } = fakeRecord(new Set(["b.test.ts"]));
		const planned = planSelectedJob(
			fakeJob(
				"tests (x)",
				["a.test.ts", "b.test.ts", "c.test.ts"],
				false
			),
			{
				spawn: () => Promise.resolve(outcomeWith(0)),
				record: port,
				checkAll: false,
				isAborted: () => false,
				print: discardOutput,
			}
		);
		expect(planned.run).toEqual(["a.test.ts", "c.test.ts"]);
		expect(planned.skipped).toEqual(["b.test.ts"]);
	});
});

/** What the runner prints when one of three files failed. */
function failedOutput(
	summary = "1 failed | 2 passed (3)",
	rest = " FAIL  src/b.test.tsx > shows a name > twice\n"
): string {
	return ` RUN  v4\n ❯ src/b.test.tsx (4 tests | 1 failed) 20ms\n\n Test Files  ${summary}\n      Tests  1 failed | 9 passed (10)\n${rest}AssertionError: no\n`;
}

describe("a runner that leaves out a file", () => {
	test("fails the job, says so, and records nothing", async () => {
		const { port, seen } = fakeRecord(new Set());
		const printed: string[] = [];
		const base = jobWith(["a.test.ts", "b.test.ts"], () => new Map(), []);
		const job: SelectedJob = {
			...base,
			prepare: (files) => ({
				...base.prepare(files),
				passesOf: () =>
					files.map((testFile) => ({ testFile, ranFiles: [] })),
				leftOut: () => 1,
			}),
		};
		const deps: JobDependencies = {
			spawn: () => Promise.resolve(outcomeWith(0)),
			record: port,
			checkAll: false,
			isAborted: () => false,
			print: (text) => printed.push(text),
		};
		const result = await runSelectedJob(planSelectedJob(job, deps), deps);
		expect(result.failed).toBe(true);
		expect(seen.recorded).toEqual([[]]);
		expect(printed.join("")).toContain("left out 1 of the test files");
	});

	test("the count comes from the runner's summary", () => {
		expect(ranFileCountOf(" Test Files  2 passed | 1 skipped (3)\n")).toBe(
			3
		);
		expect(ranFileCountOf(failedOutput())).toBe(3);
		expect(ranFileCountOf("no summary\n")).toBeUndefined();
	});
});

describe("the passes of a failed run", () => {
	const FILES = ["src/a.test.ts", "src/b.test.tsx", "src/c.test.ts"];
	const escape = String.fromCharCode(27);

	test("the other files passed when the output explains the failure in full", () => {
		expect(passedFilesOfFailedRun(failedOutput(), FILES)).toEqual([
			"src/a.test.ts",
			"src/c.test.ts",
		]);
	});

	test("colours do not hide it, and several failed tests of one file count once", () => {
		const rest = `${escape}[31m FAIL ${escape}[39m src/b.test.tsx > one\n FAIL  src/b.test.tsx > two\n`;
		expect(
			passedFilesOfFailedRun(failedOutput(undefined, rest), FILES)
		).toEqual(["src/a.test.ts", "src/c.test.ts"]);
	});

	test("a file that fails while it loads is named too", () => {
		const rest = " FAIL  src/b.test.tsx [ src/b.test.tsx ]\n";
		expect(
			passedFilesOfFailedRun(failedOutput(undefined, rest), FILES)
		).toEqual(["src/a.test.ts", "src/c.test.ts"]);
	});

	test.each([
		["no output", ""],
		[
			"more failed files than named ones",
			failedOutput("2 failed | 1 passed (3)"),
		],
		[
			"another number of files than started",
			failedOutput("1 failed | 1 passed (2)"),
		],
		[
			"a failed file that was not started",
			failedOutput(undefined, " FAIL  src/x.test.ts > one\n"),
		],
		[
			"every file passed, and the run still failed",
			failedOutput("3 passed (3)", ""),
		],
		[
			"an error outside a test",
			`${failedOutput()}Unhandled error in src/a.test.ts:\nlate\n`,
		],
		[
			"a test that prints a line like a failure",
			` FAIL  src/a.test.ts > printed\n${failedOutput()}`,
		],
	])("none passed with %s", (_label, output) => {
		expect(passedFilesOfFailedRun(output, FILES)).toEqual([]);
	});
});
