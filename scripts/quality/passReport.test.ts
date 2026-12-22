import { describe, expect, test } from "bun:test";

import { type Entry, silentTests, summaryOf } from "./passReport.ts";

function entry(fields: Partial<Entry>): Entry {
	return {
		workspace: "apps/web",
		id: "a",
		file: "src/a.ts",
		line: 1,
		change: "`a` to `b`",
		verdict: "killed",
		noticedBy: [],
		...fields,
	};
}

function ownTest(name: string, module = "src/a.ts") {
	return { name: `src/a.test.ts > ${name}`, workspace: "apps/web", module };
}

describe("silent tests", () => {
	test("are the ones that noticed no change to their module", () => {
		const entries = [entry({ noticedBy: ["src/a.test.ts > one"] })];
		expect(silentTests(entries, [ownTest("one"), ownTest("two")])).toEqual([
			ownTest("two"),
		]);
	});

	test("leave out tests whose module was not judged", () => {
		const entries = [entry({ file: "src/b.ts", verdict: "error" })];
		expect(
			silentTests(entries, [ownTest("one"), ownTest("two", "src/b.ts")])
		).toEqual([]);
	});

	test("count a catch in another module", () => {
		const entries = [
			entry({}),
			entry({ file: "src/b.ts", noticedBy: ["src/a.test.ts > one"] }),
		];
		expect(silentTests(entries, [ownTest("one")])).toEqual([]);
	});
});

test("the summary counts verdicts and puts the worst module first", () => {
	const summary = summaryOf(
		[
			entry({}),
			entry({ verdict: "survived" }),
			entry({ file: "src/b.ts", verdict: "survived" }),
			entry({ file: "src/b.ts", verdict: "survived" }),
			entry({ file: "src/c.ts", verdict: "error" }),
			entry({ file: "src/d.ts", verdict: "unreached" }),
		],
		[]
	);
	expect(summary).toContain(
		"6 changes: 1 noticed, 3 missed by the tests that run them, 1 that no test runs (20% noticed), 0 timed out, 1 not valid code or not loadable."
	);
	expect(summary.indexOf("src/b.ts | 2 | 0 | 0")).toBeLessThan(
		summary.indexOf("src/a.ts | 1 | 0 | 1")
	);
	expect(summary).toContain("src/d.ts | 0 | 1 | 0");
});
