import { describe, expect, test } from "bun:test";

import {
	changedBlocks,
	changedLines,
	isTitled,
	namedModules,
	provenTitles,
	ranked,
	testBlocks,
} from "./changedTests.ts";
import type { Mutant, TestReport } from "./mutants.ts";

const SOURCE = `import { add } from "./add.ts";

test("adds", () => {
	expect(add(1, 1)).toBe(2);
});

// no-mutant: reads a stylesheet
test("is styled", () => {
	expect(css).toContain("a");
});

test.each([1, 2])("adds %s to $name", (value) => {
	expect(add(value, 0)).toBe(value);
});
`;

function reportOf(tests: Record<string, string>): TestReport {
	return {
		testResults: [
			{
				name: "a.test.ts",
				status: "passed",
				assertionResults: Object.entries(tests).map(
					([title, status]) => ({ title, fullName: title, status })
				),
			},
		],
	};
}

function mutantAt(line: number): Mutant {
	return {
		mutant_id: String(line),
		file: "convex/a.ts",
		line,
		operator: "relational-operator",
		span: [0, 0],
		change: { from: "", to: "" },
		disposition: "planned",
	};
}

describe("the changed tests of a diff", () => {
	test("reads added lines per file, and none from a deletion", () => {
		const lines = changedLines(
			[
				"--- a/x.test.ts",
				"+++ b/x.test.ts",
				"@@ -1,0 +4,2 @@ test",
				"@@ -9 +11 @@",
				"@@ -20,3 +21,0 @@",
				"--- a/y.ts",
				"+++ b/y.ts",
				"@@ -1 +1 @@",
			].join("\n")
		);
		expect([...(lines.get("x.test.ts") ?? [])]).toEqual([4, 5, 11]);
		expect([...(lines.get("y.ts") ?? [])]).toEqual([1]);
	});

	test("a changed line picks the test it is in", () => {
		const titles = changedBlocks(SOURCE, new Set([4])).map(
			(block) => block.title
		);
		expect(titles).toEqual(["adds"]);
		expect(changedBlocks(SOURCE, new Set([1]))).toEqual([]);
	});

	test("an exemption counts for the test below it only", () => {
		expect(
			testBlocks(SOURCE).map((block) => [block.title, block.isExempt])
		).toEqual([
			["adds", false],
			["is styled", true],
			["adds %s to $name", false],
		]);
	});

	test("a title with holes matches its filled-in reports", () => {
		const [, , block] = testBlocks(SOURCE);
		expect(isTitled(block, "adds 1 to Ada")).toBe(true);
		expect(isTitled(block, "removes 1 from Ada")).toBe(false);
	});
});

describe("the modules a test names", () => {
	const known = new Set([
		"convex/a.ts",
		"convex/lib/b.ts",
		"convex/people.ts",
		"convex/setup.testing.ts",
		"test-stubs/c.ts",
	]);
	test("its own comes first, then imports and api calls; helpers are left out", () => {
		const modules = namedModules(
			"convex/a.test.ts",
			'from "./lib/b.ts"; from "../test-stubs/c.ts"; from "./setup.testing.ts"; api.people.list; internal.lib.b.run',
			(file) => known.has(file)
		);
		expect(modules).toEqual([
			"convex/a.ts",
			"convex/lib/b.ts",
			"convex/people.ts",
		]);
	});
});

describe("the order of the changes", () => {
	const module = "export const one = 1;\n\nexport const two = 2;\n// end";
	test("touched code first, then exports the tests name, then the rest", () => {
		const order = ranked(
			[mutantAt(1), mutantAt(3), mutantAt(4)],
			module,
			new Set([4]),
			"expect(one)"
		);
		expect(order.map((mutant) => mutant.line)).toEqual([4, 1, 3]);
	});
});

describe("what a run proves", () => {
	test("the tests that failed, while another passed", () => {
		expect(provenTitles(reportOf({ a: "failed", b: "passed" }))).toEqual([
			"a",
		]);
	});

	test("nothing when every test failed", () => {
		expect(provenTitles(reportOf({ a: "failed", b: "failed" }))).toEqual(
			[]
		);
	});

	test("a file with one test is judged by that test", () => {
		expect(provenTitles(reportOf({ a: "failed", b: "skipped" }))).toEqual([
			"a",
		]);
	});

	test("nothing without a report", () => {
		expect(provenTitles(undefined)).toEqual([]);
	});
});
