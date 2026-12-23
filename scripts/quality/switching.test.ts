import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Mutant } from "./mutants.ts";
import { editOf, switched, withEdit } from "./switching.ts";

type Change = { find: string; from?: string; to: string; operator?: string };

const FILE = "module.tsx";

/** A change to the first place where `find` stands in the source. */
function mutantOf(source: string, id: string, change: Change): Mutant {
	const start = Buffer.from(source).indexOf(change.find);
	return {
		mutant_id: id,
		file: FILE,
		line: 1,
		column: 1,
		operator: change.operator ?? "call-expression",
		span: [start, start + Buffer.byteLength(change.find)],
		change: { from: change.from ?? change.find, to: change.to },
		disposition: "planned",
	};
}

let folder = "";

beforeAll(() => {
	folder = mkdtempSync(path.join(tmpdir(), "jos-switching-"));
});

afterAll(() => {
	rmSync(folder, { recursive: true, force: true });
});

/** Runs the switched module with one change on, and returns its `result`. */
async function resultWith(source: string, id: string): Promise<unknown> {
	const file = path.join(folder, `${randomUUID()}.ts`);
	writeFileSync(file, `globalThis.__mutant = "${id}";\n${source}`);
	const loaded = (await import(file)) as { result: unknown };
	return loaded.result;
}

async function results(
	source: string,
	changes: Record<string, Change>
): Promise<Record<string, unknown>> {
	const mutants = Object.entries(changes).map(([id, change]) =>
		mutantOf(source, id, change)
	);
	const outcome = switched(FILE, Buffer.from(source), mutants);
	expect(outcome.inside).toHaveLength(mutants.length);
	const entries: [string, unknown][] = [];
	for (const id of ["none", ...Object.keys(changes)])
		entries.push([id, await resultWith(outcome.source, id)]);
	return Object.fromEntries(entries);
}

describe("a switched module", () => {
	test("does what it did with nothing on, and one change at a time", async () => {
		const source =
			"const é = 2; export const result = [é < 2, Math.max(é, 5)];";
		expect(
			await results(source, {
				a: { find: "é < 2", from: "<expression>", to: "true" },
				b: { find: "Math.max(é, 5)", from: "<call>", to: "void 0" },
			})
		).toEqual({ none: [false, 5], a: [true, 5], b: [false, undefined] });
	});

	test("holds a change inside another one", async () => {
		const source = "export const result = String(Math.abs(-3));";
		expect(
			await results(source, {
				outer: {
					find: "String(Math.abs(-3))",
					from: "<call>",
					to: "0",
				},
				inner: { find: "Math.abs(-3)", from: "<call>", to: "7" },
			})
		).toEqual({ none: "3", outer: 0, inner: "7" });
	});

	test("switches the statements of a function", async () => {
		const source = "function f() { return 1; }\nexport const result = f();";
		expect(
			await results(source, {
				a: { find: "return 1;", from: "<statements>", to: "" },
			})
		).toEqual({ none: 1, a: undefined });
	});

	test("keeps an optional chain whole: the rest still stops at `?.`", async () => {
		const source =
			"const none = undefined as any; const some = { a: { b: 1 } }; export const result = [none?.a.b, some?.a.b];";
		const outcome = switched(FILE, Buffer.from(source), [
			mutantOf(source, "a", {
				find: "some?.a",
				from: "<call>",
				to: "some.a",
			}),
		]);
		expect(await resultWith(outcome.source, "none")).toEqual([
			undefined,
			1,
		]);
	});

	test("keeps the object of a method call: `this` is not lost", async () => {
		const source =
			"const box = { n: 4, get() { return this.n; } }; export const result = box.get();";
		expect(
			await results(source, {
				a: { find: "4", from: "<call>", to: "9" },
				b: { find: "this.n", from: "<expression>", to: "0" },
			})
		).toEqual({ none: 4, a: 9, b: 0 });
	});

	test("leaves out a change that is not valid code", () => {
		const source = "export const result = [1].at(0);";
		const outcome = switched(FILE, Buffer.from(source), [
			mutantOf(source, "a", { find: "[1]", to: "void 0" }),
		]);
		expect(outcome.invalid).toHaveLength(1);
		expect(outcome.inside).toEqual([]);
	});
});

function textWith(source: string, change: Change): string | undefined {
	const bytes = Buffer.from(source);
	const edit = editOf(FILE, bytes, mutantOf(source, "a", change));
	return edit === undefined ? undefined : withEdit(source, edit);
}

describe("a change fallow marks by its whole expression", () => {
	test("swaps the operator between its sides", () => {
		expect(
			textWith("x = a && b && c;", {
				find: "a && b && c",
				from: "&&",
				to: "||",
				operator: "logical-operator",
			})
		).toBe("x = (a && b) || (c);");
	});

	test("drops only the `!`", () => {
		expect(
			textWith("x = !row.read;", {
				find: "!row.read",
				from: "!",
				to: "",
				operator: "unary-operator",
			})
		).toBe("x = row.read;");
	});

	test("is unclear when a pattern holds the part twice", () => {
		const change = { from: String.raw`\s`, to: String.raw`\S` };
		expect(
			textWith(String.raw`x = /a\sb/;`, {
				...change,
				find: String.raw`/a\sb/`,
				operator: "regex-literal",
			})
		).toBe(String.raw`x = /a\Sb/;`);
		expect(
			textWith(String.raw`x = /\s\s/;`, {
				...change,
				find: String.raw`/\s\s/`,
				operator: "regex-literal",
			})
		).toBeUndefined();
	});
});
