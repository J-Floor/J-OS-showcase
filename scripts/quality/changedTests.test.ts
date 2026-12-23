import { describe, expect, test } from "bun:test";

import {
	changedBlocks,
	changedLines,
	isExemptLine,
	isTitled,
	namedModules,
	testBlocks,
} from "./changedTests.ts";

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

	test("an import that starts with `test` is not a test", () => {
		const source = 'import {\n	test,\n	expect,\n} from "vitest";\n';
		expect(testBlocks(source)).toEqual([]);
	});

	test("the title of a test over a table is not a value of the table", () => {
		const source = `it.each([
	["demoted", (role: string) => role],
	["erased", noRole],
] as const)(
	"is refused when %s",
	(change) => {
		expect(change).toBe("refused");
	}
);
`;
		expect(testBlocks(source).map((block) => block.title)).toEqual([
			"is refused when %s",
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

describe("an exempt line", () => {
	test("has the reason on it or right above it", () => {
		const lines = ["// no-mutant: a log line", "log(a);", "log(b);"];
		expect([1, 2, 3].map((line) => isExemptLine(lines, line))).toEqual([
			true,
			true,
			false,
		]);
	});

	test("needs a reason", () => {
		expect(isExemptLine(["log(a); // no-mutant:"], 1)).toBe(false);
	});
});
