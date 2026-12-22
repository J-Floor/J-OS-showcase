import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import {
	CHOSEN_STAGES,
	firstFailure,
	GROUPS,
	groupOfWeek,
	type Mutant,
	runnable,
	type TestReport,
	testStages,
	verdictOf,
} from "./mutants.ts";

const WEEK = 604_800_000;
const WEB = path.resolve(import.meta.dir, "../../apps/web");

function mutant(fields: Partial<Mutant>): Mutant {
	return {
		mutant_id: "a",
		file: "convex/door.ts",
		line: 1,
		operator: "relational-operator",
		span: [0, 0],
		change: { from: "", to: "" },
		disposition: "planned",
		...fields,
	};
}

function reportOf(...statuses: string[]): TestReport {
	return {
		testResults: [
			{
				name: "a.test.ts",
				status: "passed",
				assertionResults: statuses.map((status, index) => ({
					fullName: `test ${index}`,
					title: `test ${index}`,
					status,
				})),
			},
		],
	};
}

describe("the weekly group", () => {
	test("every group has its week, and then the first comes again", () => {
		const weeks = GROUPS.map((_, index) => groupOfWeek(index * WEEK));
		expect(weeks).toEqual([...GROUPS]);
		expect(groupOfWeek(GROUPS.length * WEEK)).toBe(groupOfWeek(0));
	});

	test("a group stays the same for its whole week", () => {
		expect(groupOfWeek(WEEK - 1)).toBe(groupOfWeek(0));
		expect(groupOfWeek(WEEK)).not.toBe(groupOfWeek(0));
	});

	test("every module in a group exists", () => {
		const missing = GROUPS.flat().filter(
			(file) => !existsSync(path.join(WEB, file))
		);
		expect(missing).toEqual([]);
	});

	test("every module in a group has tests, and the chosen ones exist", () => {
		const tests = [
			...new Bun.Glob("{convex,src}/**/*.test.{ts,tsx}").scanSync(WEB),
		].map((file) => ({
			file,
			source: readFileSync(path.join(WEB, file), "utf8"),
		}));
		const untested = GROUPS.flat().filter(
			(module) => testStages(module, tests).length === 0
		);
		expect(untested).toEqual([]);
		const files = new Set(tests.map((entry) => entry.file));
		const gone = [...CHOSEN_STAGES.values()]
			.flat(2)
			.filter((file) => !files.has(file));
		expect(gone).toEqual([]);
	});
});

describe("a mutant", () => {
	test("runs only when planned, in the order of its id", () => {
		const order = runnable([
			mutant({ mutant_id: "c", line: 1 }),
			mutant({ mutant_id: "b", disposition: "pruned" }),
			mutant({ mutant_id: "a", line: 9 }),
		]);
		expect(order.map((entry) => entry.mutant_id)).toEqual(["a", "c"]);
	});
});

describe("the tests of a module", () => {
	test("its own test file runs before the others that name it", () => {
		expect(
			testStages("convex/door.ts", [
				{ file: "convex/log.test.ts", source: "api.door.open" },
				{ file: "convex/door.test.ts", source: "" },
				{ file: "convex/a.test.ts", source: 'from "./door.ts"' },
			])
		).toEqual([
			["convex/door.test.ts"],
			["convex/log.test.ts", "convex/a.test.ts"],
		]);
	});

	test("a longer name is another module", () => {
		expect(
			testStages("convex/door.ts", [
				{ file: "convex/doorLog.test.ts", source: "api.doorLog.list" },
				{ file: "convex/b.test.ts", source: 'from "./backdoor.ts"' },
			])
		).toEqual([]);
	});

	test("a nested module is called by its whole path", () => {
		const stages = testStages("convex/lib/roles.ts", [
			{ file: "convex/a.test.ts", source: "internal.lib.roles.of" },
			{ file: "convex/b.test.ts", source: "internal.roles.of" },
		]);
		expect(stages).toEqual([["convex/a.test.ts"]]);
	});

	test("app code is named by its import only", () => {
		const stages = testStages("src/lib/call.ts", [
			{ file: "src/a.test.tsx", source: 'from "../lib/call.ts"' },
			{ file: "src/b.test.tsx", source: "api.lib.call" },
		]);
		expect(stages).toEqual([["src/a.test.tsx"]]);
	});
});

describe("a verdict", () => {
	test("a failed test kills, and is named", () => {
		const report = reportOf("passed", "failed");
		expect(verdictOf({ isTimedOut: false, exitCode: 1, report })).toBe(
			"killed"
		);
		expect(firstFailure(report)).toBe("test 1");
	});

	test("a green run survives", () => {
		expect(
			verdictOf({
				isTimedOut: false,
				exitCode: 0,
				report: reportOf("passed"),
			})
		).toBe("survived");
	});

	test("a red run without a failed test is an error, not a kill", () => {
		expect(
			verdictOf({
				isTimedOut: false,
				exitCode: 1,
				report: reportOf("passed"),
			})
		).toBe("error");
	});

	test("a run without a report is an error, even at exit 0", () => {
		expect(
			verdictOf({ isTimedOut: false, exitCode: 0, report: undefined })
		).toBe("error");
	});

	test("a run over its time is a timeout", () => {
		expect(
			verdictOf({ isTimedOut: true, exitCode: null, report: undefined })
		).toBe("timeout");
	});
});
