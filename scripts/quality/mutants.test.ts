import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import path from "node:path";

import {
	CHOSEN_STAGES,
	provenTests,
	type Mutant,
	runnable,
	type TestReport,
	testStages,
	verdictOf,
} from "./mutants.ts";

const WEB = path.resolve(import.meta.dir, "../../apps/web");

function mutant(fields: Partial<Mutant>): Mutant {
	return {
		mutant_id: "a",
		file: "convex/door.ts",
		line: 1,
		column: 1,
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
				startTime: 0,
				endTime: 1,
				assertionResults: statuses.map((status, index) => ({
					ancestorTitles: [],
					fullName: `test ${index}`,
					title: `test ${index}`,
					failureMessages: [],
					status,
				})),
			},
		],
	};
}

describe("the chosen tests", () => {
	test("exist, and so do the modules they are for", () => {
		const files = [...CHOSEN_STAGES].flatMap(([module, stages]) => [
			module,
			...stages.flat(),
		]);
		const gone = files.filter((file) => !existsSync(path.join(WEB, file)));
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
	test("a failed test kills", () => {
		const report = reportOf("passed", "failed");
		expect(verdictOf({ isTimedOut: false, exitCode: 1, report })).toBe(
			"killed"
		);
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

function titles(...statuses: string[]): string[] {
	return provenTests(reportOf(...statuses)).map(({ test }) => test.title);
}

describe("what a run proves", () => {
	test("the tests that failed, while another passed", () => {
		expect(titles("failed", "passed")).toEqual(["test 0"]);
	});

	test("nothing when every test failed", () => {
		expect(titles("failed", "failed")).toEqual([]);
	});

	test("a file with one test is judged by that test", () => {
		expect(titles("failed", "skipped")).toEqual(["test 0"]);
	});

	test("nothing without a report", () => {
		expect(provenTests(undefined)).toEqual([]);
	});
});
