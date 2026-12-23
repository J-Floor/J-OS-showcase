import { describe, expect, test } from "bun:test";

import type { TestReport } from "./mutants.ts";
import { reachIn, stagesFor } from "./reach.ts";

type FileReport = TestReport["testResults"][number];

function fileReport(name: string, failures: string[]): FileReport {
	return {
		name: `/tmp/checkout/apps/web/${name}`,
		status: "failed",
		startTime: 0,
		endTime: 1,
		assertionResults: [
			{
				title: "ok",
				ancestorTitles: [],
				fullName: "ok",
				status: "passed",
				failureMessages: [],
			},
			...failures.map((message) => ({
				title: "t",
				ancestorTitles: [],
				fullName: "t",
				status: "failed",
				failureMessages: [message],
			})),
		],
	};
}

describe("what the copies report", () => {
	test("lists the test files that reach each change", () => {
		const { filesOf, unknown } = reachIn(
			{
				testResults: [
					fileReport("src/a.zzreach.test.ts", [
						"Error: @@reach:1a,2b@@\n at x",
					]),
					fileReport("src/b.zzreach.test.tsx", ["@@reach:2b@@"]),
					fileReport("src/c.zzreach.test.ts", ["@@reach:@@"]),
				],
			},
			["src/a.test.ts", "src/b.test.tsx", "src/c.test.ts"]
		);
		expect([...filesOf]).toEqual([
			["1a", ["src/a.test.ts"]],
			["2b", ["src/a.test.ts", "src/b.test.tsx"]],
		]);
		expect(unknown).toEqual([]);
	});

	test("a file with a failure of its own, or no report, is unknown", () => {
		const { filesOf, unknown } = reachIn(
			{
				testResults: [
					fileReport("src/a.zzreach.test.ts", [
						"expected 1",
						"@@reach:1a@@",
					]),
				],
			},
			["src/a.test.ts", "src/gone.test.ts"]
		);
		expect(filesOf.size).toBe(0);
		expect(unknown).toEqual(["src/a.test.ts", "src/gone.test.ts"]);
	});
});

describe("the stages of a change", () => {
	const durations = new Map([
		["slow", 9],
		["quick", 1],
		["own", 5],
	]);

	test("the module's own tests, then the others from the quickest", () => {
		expect(
			stagesFor(["slow", "own", "quick"], new Set(["own"]), durations)
		).toEqual([["own"], ["quick", "slow"]]);
	});

	test("none when no test reaches it", () => {
		expect(stagesFor([], new Set(["own"]), durations)).toEqual([]);
	});

	test("code that everything uses is not tried on everything", () => {
		const files = Array.from({ length: 100 }, (_, index) => `f${index}`);
		const stages = stagesFor(files, new Set(), durations);
		expect(stages.map((stage) => stage.length)).toEqual([5, 5, 5]);
	});
});
