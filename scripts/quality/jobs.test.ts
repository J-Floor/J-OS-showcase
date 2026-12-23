import { describe, expect, test } from "bun:test";

import {
	aloneOutcome,
	measuredIn,
	type Outcome,
	turnOutcomes,
} from "./jobs.ts";
import { CONTROL, HIT, looped, turnOf } from "./looped.ts";
import type { TestReport } from "./mutants.ts";

type FileReport = TestReport["testResults"][number];

function report(
	tests: [titles: string[], status: string, message?: string][],
	message = ""
): FileReport {
	const isRed = message !== "" || tests.some(([, one]) => one === "failed");
	return {
		name: "a.test.ts",
		status: isRed ? "failed" : "passed",
		message,
		startTime: 0,
		endTime: 100,
		assertionResults: tests.map(([titles, status, failure = ""]) => ({
			ancestorTitles: titles.slice(0, -1),
			title: titles.at(-1) ?? "",
			fullName: titles.join(" "),
			status,
			duration: 10,
			failureMessages: [failure],
		})),
	};
}

describe("a looped test file", () => {
	const source = `import { a } from "./a.ts";
vi.mock("./b.ts");
const shared = 1;
beforeEach(reset);
test("one", () => {});
for (const n of [1, 2]) test(\`t \${n}\`, () => {});
describe.each([1])("d", () => {
	it("in", () => {});
});
function helper() { return test; }
`;
	const text =
		looped("a.test.ts", source, [
			{ id: "1a", tests: [] },
			{ id: "2b", tests: [] },
		]) ?? "";
	const [top = "", loop = ""] = text.split('for (const __id of ["1a","2b"])');

	test("keeps imports, mocks, helpers and hooks outside the loop", () => {
		for (const kept of ["import { a }", "vi.mock", "shared", "beforeEach"])
			expect(top).toContain(kept);
		expect(top).toContain("function helper");
		expect(loop).not.toContain("vi.mock");
	});

	test("repeats every statement that makes tests", () => {
		for (const moved of [
			'test("one"',
			"for (const n of",
			"describe.each",
		]) {
			expect(loop).toContain(moved);
			expect(top).not.toContain(moved);
		}
	});

	test("is nothing for a file that does not parse", () => {
		expect(looped("a.test.ts", "test(", [])).toBeUndefined();
	});
});

test("a full name splits into its turn and its name in the file", () => {
	expect(turnOf(["@@1a", "in", "works"])).toEqual({
		id: "1a",
		name: "in > works",
	});
	expect(turnOf(["in", "works"])).toBeUndefined();
});

describe("the turns of a report", () => {
	const turns = [{ id: "x", tests: ["a", "b"] }];
	const ran = [
		[["@@x", "a"], "failed"],
		[["@@x", "b"], "passed"],
		[["@@x", HIT], "passed"],
	] as [string[], string][];
	const control = [
		[[`@@${CONTROL}`, "a"], "passed"],
		[[`@@${CONTROL}`, HIT], "failed"],
	] as [string[], string][];
	const unusable = new Map<string, Outcome>([["x", { kind: "unusable" }]]);

	test("tell which tests failed on a change", () => {
		expect(turnOutcomes(turns, report([...ran, ...control]))).toEqual(
			new Map([["x", { kind: "ran", failed: ["a"], passed: ["b"] }]])
		);
	});

	test("do not count the failure of a test that stays red without a change", () => {
		const left: [string[], string][] = [
			[[`@@${CONTROL}`, "a"], "failed"],
			[[`@@${CONTROL}`, "b"], "passed"],
		];
		expect(turnOutcomes(turns, report([...ran, ...left]))).toEqual(
			unusable
		);
		const both = ran.map(([titles, status]): [string[], string] => [
			titles,
			titles.at(-1) === "b" ? "failed" : status,
		]);
		expect(turnOutcomes(turns, report([...both, ...left]))).toEqual(
			unusable
		);
		const [one] = turnOutcomes(
			[{ ...turns[0], isStoppingEarly: true }],
			report([...both, ...left])
		).values();
		expect(one).toEqual({ kind: "ran", failed: ["b"], passed: [] });
	});

	test("say nothing without a control turn", () => {
		expect(turnOutcomes(turns, report(ran))).toEqual(unusable);
	});

	test("say nothing about a change that no test ran", () => {
		const missed = ran.map(([titles, status]): [string[], string] => [
			titles,
			titles.at(-1) === HIT ? "failed" : status,
		]);
		expect(turnOutcomes(turns, report([...missed, ...control]))).toEqual(
			unusable
		);
	});

	test("say nothing when a test of the turn is missing", () => {
		const part = ran.slice(1);
		expect(turnOutcomes(turns, report([...part, ...control]))).toEqual(
			unusable
		);
	});
});

describe("a change alone", () => {
	test("tells which tests failed", () => {
		const one = report([
			[["in", "a"], "failed"],
			[["b"], "passed"],
		]);
		expect(aloneOutcome(one)).toEqual({
			kind: "ran",
			failed: ["in > a"],
			passed: ["b"],
		});
	});

	test("fails a file that does not load any more", () => {
		expect(aloneOutcome(report([], "no export"))).toMatchObject({
			kind: "ran",
			failed: ["a.test.ts"],
		});
	});

	test("says nothing when the code ran before the switch", () => {
		const late = report([], "the change ran before it was switched on");
		expect(aloneOutcome(late)).toEqual({ kind: "unusable" });
	});
});

describe("a measured file", () => {
	const message =
		'@@reached:{"atImport":["m"],"tests":{"in > a":["x","y"],"b":[]}}@@';

	test("gives what each test reaches, and the time to load", () => {
		const one = measuredIn(
			report([
				[["in", "a"], "passed"],
				[["b"], "passed"],
				[["@@reach"], "failed", message],
			])
		);
		expect(one?.atImport).toEqual(new Set(["m"]));
		expect(one?.tests.get("in > a")).toEqual({
			reached: new Set(["x", "y"]),
			duration: 10,
		});
		expect(one?.loading).toBe(1500);
	});

	test("is nothing when one of its own tests fails", () => {
		const red = report([
			[["b"], "failed"],
			[["@@reach"], "failed", message],
		]);
		expect(measuredIn(red)).toBeUndefined();
	});
});
