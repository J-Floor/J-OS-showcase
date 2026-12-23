import { describe, expect, test } from "bun:test";

import type { TestBlock } from "./changedTests.ts";
import { type Measured, type Outcome, outcomeKey } from "./jobs.ts";
import {
	changesFor,
	type CodeItem,
	filesToMeasure,
	nextJobs,
	settle,
	type TestItem,
} from "./rounds.ts";

const FILE = "src/a.test.ts";
const OTHER_FILE = "src/b.test.ts";
const PLENTY = 1_000_000;

function block(title: string): TestBlock {
	return { title, firstLine: 1, lastLine: 2, source: "", isExempt: false };
}

function measuredOf(tests: Record<string, string[]>): Measured {
	return {
		atImport: new Set(),
		loading: 100,
		tests: new Map(
			Object.entries(tests).map(([name, ids]) => [
				name,
				{ reached: new Set(ids), duration: 10 },
			])
		),
	};
}

const MEASURED = measuredOf({
	"list > adds 1": ["all", "own", "some"],
	"list > adds 2": ["all", "own2"],
	removes: ["all", "some"],
});
const ALL = new Map([[FILE, MEASURED]]);

function testItem(title: string): TestItem {
	return {
		kind: "test",
		file: FILE,
		block: block(title),
		changes: changesFor(block(title), MEASURED),
		state: "open",
		tried: 0,
	};
}

function codeItem(id: string, files = [FILE]): CodeItem {
	return {
		kind: "code",
		id,
		files,
		passed: [],
		confirmIn: undefined,
		state: "open",
	};
}

function answer(id: string, outcome: Outcome, file = FILE) {
	return new Map([[outcomeKey(file, id), outcome]]);
}

describe("the changes for a test", () => {
	test("are those it reaches, the ones few others reach first", () => {
		expect(changesFor(block("removes"), MEASURED)).toEqual([
			{ id: "some", tests: ["removes"], isShared: false },
			{
				id: "all",
				tests: ["removes", "list > adds 1", "list > adds 2"],
				isShared: true,
			},
		]);
	});

	test("of a table are those that any of its rows reaches", () => {
		const ids = changesFor(block("adds %s"), MEASURED).map(({ id }) => id);
		expect(ids.toSorted()).toEqual(["all", "own", "own2", "some"]);
	});
});

describe("the next jobs", () => {
	const known = { measured: ALL, alone: new Set<string>(), budget: PLENTY };

	test("load a file once, with only the tests that reach each change", () => {
		const jobs = nextJobs([codeItem("some"), codeItem("own2")], 0, known);
		expect(jobs).toEqual([
			{
				file: FILE,
				turns: [
					{
						id: "some",
						tests: ["removes", "list > adds 1"],
						isStoppingEarly: true,
					},
					{
						id: "own2",
						tests: ["list > adds 2"],
						isStoppingEarly: true,
					},
				],
				cost: 130,
			},
		]);
	});

	test("run a turn to its end when a changed test needs it", () => {
		const [job] = nextJobs(
			[testItem("removes"), codeItem("some")],
			0,
			known
		);
		expect(job).toMatchObject({
			turns: [{ id: "some", isStoppingEarly: false }, { id: "all" }],
		});
	});

	test("try a few tests on a line first, then the others", () => {
		const names = Array.from({ length: 7 }, (_, index) => `t${index}`);
		const many = measuredOf(
			Object.fromEntries(names.map((name) => [name, ["x"]]))
		);
		const item = codeItem("x");
		const all = { ...known, measured: new Map([[FILE, many]]) };
		const first = names.slice(0, 5);
		expect(nextJobs([item], 0, all)).toMatchObject([
			{ turns: [{ tests: first }] },
		]);
		settle(
			[item],
			answer("x", { kind: "ran", failed: [], passed: first }),
			new Set()
		);
		expect(nextJobs([item], 1, all)).toMatchObject([
			{ turns: [{ tests: ["t5", "t6"] }] },
		]);
	});

	test("give a change that no test reaches while it runs its own load", () => {
		expect(nextJobs([codeItem("module")], 0, known)).toEqual([
			{ file: FILE, alone: "module", cost: 130 },
		]);
	});

	test("do the same for a change whose turn said nothing", () => {
		const alone = new Set([outcomeKey(FILE, "some")]);
		expect(nextJobs([codeItem("some")], 0, { ...known, alone })).toEqual([
			{ file: FILE, alone: "some", cost: 130 },
		]);
	});

	test("stop at the time that is left", () => {
		const items = [codeItem("m1"), codeItem("m2"), codeItem("m3")];
		expect(nextJobs(items, 0, { ...known, budget: 270 })).toHaveLength(2);
	});
});

test("a file is measured before a change to a line needs it", () => {
	const items = [
		codeItem("x", [FILE, "src/c.test.ts"]),
		codeItem("y", [OTHER_FILE]),
	];
	expect(filesToMeasure(items, ALL)).toEqual([OTHER_FILE]);
});

function settled(id: string, outcome: Outcome): TestItem {
	const item = testItem("removes");
	settle([item], answer(id, outcome), new Set());
	return item;
}

describe("a changed test", () => {
	test("is proven when it fails on a change", () => {
		const outcome: Outcome = {
			kind: "ran",
			failed: ["removes"],
			passed: [],
		};
		expect(settled("some", outcome).state).toBe("proven");
	});

	test("is not proven by a change that fails the whole file", () => {
		const failed = ["removes", "list > adds 1", "list > adds 2"];
		const item = settled("all", { kind: "ran", failed, passed: [] });
		expect(item).toMatchObject({ state: "open", tried: 1 });
	});

	test("is not proven by another test, nor by a run that hung", () => {
		const other: Outcome = {
			kind: "ran",
			failed: ["list > adds 1"],
			passed: ["removes"],
		};
		expect(settled("some", other).state).toBe("open");
		expect(settled("some", { kind: "hung" }).state).toBe("open");
	});

	test("is unproven once every change it reaches was tried", () => {
		const item = testItem("removes");
		const passed: Outcome = {
			kind: "ran",
			failed: [],
			passed: ["removes"],
		};
		settle([item], answer("some", passed), new Set());
		settle([item], answer("all", passed), new Set());
		expect(item).toMatchObject({ state: "unproven", tried: 2 });
	});
});

describe("a change to a line", () => {
	test("is noticed by a failed test, or by a run that hangs", () => {
		const outcomes: Outcome[] = [
			{ kind: "ran", failed: ["a"], passed: [] },
			{ kind: "hung" },
		];
		for (const outcome of outcomes) {
			const item = codeItem("x");
			settle([item], answer("x", outcome), new Set());
			expect(item.state).toBe("noticed");
		}
	});

	test("is missed only after the last file that runs it", () => {
		const item = codeItem("x", [FILE, OTHER_FILE]);
		const passed: Outcome = { kind: "ran", failed: [], passed: ["a"] };
		settle([item], answer("x", passed), new Set());
		expect(item).toMatchObject({ state: "open", files: [OTHER_FILE] });
		settle([item], answer("x", passed, OTHER_FILE), new Set());
		expect(item.state).toBe("missed");
	});

	test("is confirmed with a load of its own before it is missed", () => {
		const item = { ...codeItem("x", [FILE]), confirmIn: FILE };
		const passed: Outcome = { kind: "ran", failed: [], passed: ["a"] };
		const alone = new Set<string>();
		settle([item], answer("x", passed), alone);
		expect(item).toMatchObject({ state: "open", files: [FILE] });
		expect(alone).toEqual(new Set([outcomeKey(FILE, "x")]));
		settle([item], answer("x", passed), alone);
		expect(item.state).toBe("missed");
	});

	test("gets a load of its own when its turn says nothing, once", () => {
		const item = codeItem("x");
		const alone = new Set<string>();
		settle([item], answer("x", { kind: "unusable" }), alone);
		expect(item.state).toBe("open");
		expect(alone).toEqual(new Set([outcomeKey(FILE, "x")]));
		settle([item], answer("x", { kind: "unusable" }), alone);
		expect(item.state).toBe("unknown");
	});

	test("stays open when the time ran out", () => {
		const item = codeItem("x");
		settle([item], new Map(), new Set());
		expect(item.state).toBe("open");
	});
});
