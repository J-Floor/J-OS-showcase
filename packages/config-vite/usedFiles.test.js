/* oxlint-disable max-lines -- the plugin's tests are one cohesive set: they read the same marker code */
/* oxlint-disable no-magic-numbers -- the numbers are the expected values of the instrumented code */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runInThisContext } from "node:vm";

import { instrumentSource, usedFilesPlugin } from "./usedFiles.js";

const PATH = "apps/web/src/sample.ts";

/** Runs instrumented code (no module syntax) and returns what it returns, with the marks it made. */
function evaluate(code, body) {
	const marks = [];
	const token = {};
	process[Symbol.for("jos.used-files")] = {
		current: token,
		base: new Set(),
		mark: (name) => marks.push(name),
	};
	try {
		const run = runInThisContext(
			`(() => {\n${code}\nreturn (${body});\n})`
		);
		return { result: run(), marks };
	} finally {
		process[Symbol.for("jos.used-files")] = undefined;
	}
}

/** The function that instrumented code declares under `name`. */
function functionOf(code, name) {
	return runInThisContext(`(() => {\n${code}\nreturn ${name};\n})`)();
}

function lineCount(text) {
	return text.split("\n").length;
}

describe("instrumentSource marks", () => {
	test.each([
		["a declaration", "function f() { return 1; }", "f()", 1],
		[
			"a function expression",
			"const f = function () { return 2; };",
			"f()",
			2,
		],
		["an arrow", "const f = () => 3;", "f()", 3],
		["an arrow with an object", "const f = () => ({ a: 3 });", "f().a", 3],
		["a method", "const o = { m() { return 4; } };", "o.m()", 4],
		["a getter", "const o = { get v() { return 5; } };", "o.v", 5],
		[
			"a setter",
			"const o = { set v(x) { this.s = x; } };",
			"(o.v = 6, o.s)",
			6,
		],
		[
			"a constructor",
			"class C { constructor() { this.a = 7; } }",
			"new C().a",
			7,
		],
		[
			"a derived constructor",
			"class B {} class D extends B { constructor() { super(); this.b = 8; } }",
			"new D().b",
			8,
		],
		["a generator", "function* g() { yield 9; }", "g().next().value", 9],
	])("%s marks its module exactly once", (_label, code, call, value) => {
		const { result, marks } = evaluate(
			instrumentSource(code, { mark: PATH }),
			`(${call}, ${call})`
		);
		expect(result).toBe(value);
		// The module's own top level marks once, and the function once.
		expect(marks).toEqual([PATH, PATH]);
	});

	test("an async arrow marks its module and keeps its value", async () => {
		const { result, marks } = evaluate(
			instrumentSource("const f = async () => 4;", { mark: PATH }),
			"f()"
		);
		expect(await result).toBe(4);
		expect(marks).toEqual([PATH, PATH]);
	});

	describe("an import() asks for its target", () => {
		const TARGET = "apps/web/convex/events.ts";
		const key = Symbol.for("jos.used-files");
		// The call itself cannot load anything here: a promise stands in for it.
		function load(code) {
			const out = instrumentSource(code, {
				mark: PATH,
				resolveImport: (specifier) =>
					specifier === "./events.ts" ? TARGET : undefined,
			});
			return out.replaceAll(/import\([^)]*\)/g, "Promise.resolve()");
		}
		function open(record) {
			const sink = {
				used: new Set(),
				ran: new Set(),
				asked: new Set(record.loadAsked),
			};
			record.started = true;
			record.file = sink;
			record.current = {};
			return sink;
		}

		test.each([
			['import("./events.ts")', [TARGET]],
			["import(`./events.ts`)", [TARGET]],
			['import("pkg")', []],
		])("%s, again for each test file that runs the call", (call, asked) => {
			process[key] = undefined;
			const run = functionOf(load(`const f = () => ${call};`), "f");
			const first = open(process[key]);
			void run();
			const second = open(process[key]);
			void run();
			expect([...first.asked]).toEqual(asked);
			expect([...second.asked]).toEqual(asked);
			// The target ran none of its code: it is asked for, not used.
			expect(second.used.has(TARGET)).toBe(false);
			process[key] = undefined;
		});

		test("a call that runs while its module loads counts for every later file", () => {
			process[key] = undefined;
			functionOf(
				load(
					'const pending = import("./events.ts"); const f = () => 1;'
				),
				"f"
			);
			expect([...open(process[key]).asked]).toEqual([TARGET]);
			expect([...open(process[key]).asked]).toEqual([TARGET]);
			process[key] = undefined;
		});
	});

	test("an arrow with an expression body returns its value, objects included", () => {
		const out = instrumentSource(
			"const make = () => ({ a: 1 });\nconst seq = (x) => (x, x + 1);\nconst nest = () => () => 9;",
			{ mark: PATH }
		);
		const { result, marks } = evaluate(out, "{ make, seq, nest }");
		expect(result.make()).toEqual({ a: 1 });
		expect(result.seq(4)).toBe(5);
		expect(result.nest()()).toBe(9);
		expect(marks).toContain(PATH);
	});

	test("a directive at the start of a function body stays first", () => {
		const out = instrumentSource(
			'function strict() { "use strict"; return this; }',
			{ mark: PATH }
		);
		const { result, marks } = evaluate(out, "strict");
		expect(result.call(undefined)).toBeUndefined();
		expect(marks).toEqual([PATH]);
	});

	test("a directive at module level stays first", () => {
		const out = instrumentSource('"use node";\nconst v = () => 1;', {
			mark: PATH,
		});
		expect(out.startsWith('"use node";')).toBe(true);
	});

	test("no line is added: the line count is kept, with the tail on the last line", () => {
		const code = "function a() {\n  return 1;\n}\nconst b = () =>\n  2;\n";
		const out = instrumentSource(code, { mark: PATH });
		expect(lineCount(out)).toBe(lineCount(code));
	});

	test("a last line with a line comment keeps the declaration out of the comment", () => {
		const code = "const a = () => 1; // last";
		const out = instrumentSource(code, { mark: PATH });
		const { result } = evaluate(out, "a");
		expect(result()).toBe(1);
	});

	test("the marker works before the module's own top level has run", () => {
		const code =
			"const early = hoisted();\nfunction hoisted() { return 1; }";
		const out = instrumentSource(code, { mark: PATH });
		const { marks } = evaluate(out, "early");
		expect(new Set(marks)).toEqual(new Set([PATH]));
	});

	test("the marker does nothing when no list is open", () => {
		const out = instrumentSource("function f() { return 1; }", {
			mark: PATH,
		});
		process[Symbol.for("jos.used-files")] = undefined;
		const fn = functionOf(out, "f");
		expect(fn()).toBe(1);
	});
});

describe("instrumentSource: the record of a worker", () => {
	test("a new file token marks the module again, and an old one is not marked twice", () => {
		const out = instrumentSource("function f() { return 1; }", {
			mark: PATH,
		});
		const fn = functionOf(out, "f");
		const first = [];
		process[Symbol.for("jos.used-files")] = {
			current: {},
			mark: (name) => first.push(name),
		};
		fn();
		fn();
		expect(first).toEqual([PATH]);
		const second = [];
		process[Symbol.for("jos.used-files")] = {
			current: {},
			mark: (name) => second.push(name),
		};
		fn();
		expect(second).toEqual([PATH]);
		process[Symbol.for("jos.used-files")] = undefined;
	});

	test("class fields and static blocks run code without a function: they mark too", () => {
		const code = `
class Field { value = 1; static { Field.ready = true; } }
class Private { #secret = 2; read() { return this.#secret; } }
`;
		const out = instrumentSource(code, { mark: PATH });
		const { result, marks } = evaluate(out, "{ Field, Private }");
		expect(result.Field.ready).toBe(true);
		expect(marks.length).toBeGreaterThan(0);
		expect(marks.every((mark) => mark === PATH)).toBe(true);
		process[Symbol.for("jos.used-files")] = {
			current: {},
			mark: (name) => marks.push(`again:${name}`),
		};
		Reflect.construct(result.Field, []);
		expect(marks.some((mark) => mark === `again:${PATH}`)).toBe(true);
		process[Symbol.for("jos.used-files")] = undefined;
	});
});

describe("instrumentSource: the record between files", () => {
	test("a mark counts for every file only before the first one opens, and is dropped between files", () => {
		const key = Symbol.for("jos.used-files");
		process[key] = undefined;
		const run = functionOf(
			instrumentSource("function f() { return 1; }", { mark: PATH }),
			"() => f()"
		);
		const record = process[key];
		record.base.used.clear();
		record.base.ran.clear();
		record.current = {};
		run();
		expect([...record.base.used]).toEqual([PATH]);
		expect([...record.base.ran]).toEqual([PATH]);
		record.base.used.clear();
		record.base.ran.clear();
		record.started = true;
		record.current = {};
		run();
		expect([...record.base.used]).toEqual([]);
		record.file = { used: new Set(), ran: new Set() };
		record.current = {};
		run();
		expect([...record.file.used]).toEqual([PATH]);
		expect([...record.file.ran]).toEqual([PATH]);
		process[key] = undefined;
	});

	test("a test announcement is the first statement, and marks nothing in the test file", () => {
		const code =
			"function inside() { return 1; }\ntest('x', () => inside());";
		const out = instrumentSource(code, {
			announce: "virtual:jos-used-files/apps/web/src/sample.test.ts",
		});
		expect(
			out.startsWith(
				'import "virtual:jos-used-files/apps/web/src/sample.test.ts";'
			)
		).toBe(true);
		expect(out.includes("__josUsed")).toBe(false);
	});

	test("code that fails to parse throws", () => {
		expect(() => instrumentSource("function (", { mark: PATH })).toThrow();
	});
});

/** What Vitest hands to the plugin: the generators of the cache key, collected. */
function configured(plugin, mode = "test") {
	const generators = [];
	plugin.configResolved({ mode });
	plugin.configureVitest({
		defineCacheKeyGenerator: (generator) => generators.push(generator),
	});
	return { plugin, cacheKey: () => generators.map((make) => make()).join() };
}

/** The plugin in a test run, with the run directory set (or unset when `directory` is undefined). */
function testPlugin(directory) {
	if (directory === undefined) {
		delete process.env.JOS_USED_FILES_DIR;
	} else {
		process.env.JOS_USED_FILES_DIR = directory;
	}
	return configured(usedFilesPlugin({ repositoryRoot: "/repo" })).plugin;
}

afterEach(() => {
	delete process.env.JOS_USED_FILES_DIR;
});

describe("usedFilesPlugin", () => {
	test("without a run directory it changes nothing: CI and a plain test run are untouched", () => {
		const { plugin, cacheKey } = configured(
			usedFilesPlugin({ repositoryRoot: "/repo" })
		);
		expect(
			plugin.transform("const a = () => 1;", "/repo/apps/web/src/a.ts")
		).toBeNull();
		expect(cacheKey()).toBe("");
	});

	test("a marked run has a cache key of its own, so its files are never taken for unmarked ones", () => {
		process.env.JOS_USED_FILES_DIR = "/run";
		const { cacheKey } = configured(
			usedFilesPlugin({ repositoryRoot: "/repo" })
		);
		expect(cacheKey()).toMatch(/^jos-used-files:[0-9a-f]{64}$/);
	});

	test("when Vitest takes no cache key, nothing is marked and the run says that it has no lists", () => {
		const directory = mkdtempSync(path.join(tmpdir(), "used-test-"));
		process.env.JOS_USED_FILES_DIR = directory;
		const plugin = usedFilesPlugin({ repositoryRoot: "/repo" });
		plugin.configResolved({ mode: "test" });
		expect(
			plugin.transform("const a = () => 1;", "/repo/apps/web/src/a.ts")
		).toBeNull();
		expect(
			readFileSync(path.join(directory, "parse-failure.txt"), "utf8")
		).toContain("cache key");
	});

	test("outside Vite's test mode the plugin changes nothing", () => {
		process.env.JOS_USED_FILES_DIR = "/run";
		const { plugin } = configured(
			usedFilesPlugin({ repositoryRoot: "/repo" }),
			"production"
		);
		expect(
			plugin.transform("const a = () => 1;", "/repo/apps/web/src/a.ts")
		).toBeNull();
		expect(
			plugin.resolveId("virtual:jos-used-files/apps/web/src/a.test.ts")
		).toBeNull();
	});
});

describe("usedFilesPlugin: which files it marks", () => {
	test("it leaves node_modules, styles and virtual modules alone", () => {
		const plugin = testPlugin("/run");
		expect(
			plugin.transform("const a = () => 1;", "/repo/node_modules/x/a.js")
		).toBeNull();
		expect(
			plugin.transform(".a{}", "/repo/apps/web/src/a.scss")
		).toBeNull();
		expect(plugin.transform("const a = () => 1;", "\0virtual")).toBeNull();
	});

	test.each(["raw", "url", "raw&lang.ts", "import&raw"])(
		"an import of a test file's text (?%s) is no code: it starts no list",
		(query) => {
			const plugin = testPlugin("/run");
			expect(
				plugin.transform(
					'export default "test code"',
					`/repo/apps/web/src/a.test.ts?${query}`
				)
			).toBeNull();
		}
	);

	test("a query that Vite adds to real code does not hide it", () => {
		const plugin = testPlugin("/run");
		expect(
			plugin.transform(
				"export const a = () => 1;",
				"/repo/apps/web/src/a.ts?v=1234"
			).code
		).toContain('"apps/web/src/a.ts"');
	});

	test("it finds the file that an import() loads, with or without its ending", () => {
		const root = mkdtempSync(path.join(tmpdir(), "used-root-"));
		mkdirSync(path.join(root, "apps/web/convex"), { recursive: true });
		writeFileSync(path.join(root, "apps/web/convex/events.ts"), "");
		process.env.JOS_USED_FILES_DIR = "/run";
		const plugin = usedFilesPlugin({ repositoryRoot: root });
		plugin.configResolved({
			mode: "test",
			root: path.join(root, "apps/web"),
		});
		plugin.configureVitest({ defineCacheKeyGenerator: () => undefined });
		for (const specifier of [
			"./events.ts",
			"./events",
			"/convex/events.ts",
			path.join(root, "apps/web/convex/events.ts"),
		]) {
			const { code } = plugin.transform(
				`export const load = () => import(${JSON.stringify(specifier)});`,
				path.join(root, "apps/web/convex/a.ts")
			);
			expect(code).toContain('ask("apps/web/convex/events.ts")');
		}
		const { code } = plugin.transform(
			'export const load = () => import("./missing.ts");',
			path.join(root, "apps/web/convex/a.ts")
		);
		expect(code).not.toContain('missing.ts",false)');
	});

	test("a source file outside the repository is left alone", () => {
		const plugin = testPlugin("/run");
		expect(
			plugin.transform("const a = () => 1;", "/elsewhere/a.ts")
		).toBeNull();
	});

	test("a source file inside the repository is marked with its repository path", () => {
		const plugin = testPlugin("/run");
		const transformed = plugin.transform(
			"export const a = () => 1;",
			"/repo/apps/web/src/a.ts"
		);
		expect(transformed.code).toContain('"apps/web/src/a.ts"');
	});

	test("a test file announces itself and names its own path; the list directory is read at run time", () => {
		const plugin = testPlugin("/run");
		const transformed = plugin.transform(
			"import { x } from './x';\ntest('t', () => x());",
			"/repo/apps/web/src/a.test.ts"
		);
		expect(
			transformed.code.startsWith(
				'import "virtual:jos-used-files/apps/web/src/a.test.ts";'
			)
		).toBe(true);
		expect(
			plugin.resolveId("virtual:jos-used-files/apps/web/src/a.test.ts")
		).toBe("\0jos-used-files:apps/web/src/a.test.ts");
		const loaded = plugin.load("\0jos-used-files:apps/web/src/a.test.ts");
		expect(loaded).toContain("afterAll");
		expect(loaded).toContain("process.env.JOS_USED_FILES_DIR");
		expect(loaded).not.toContain("/tmp/");
	});
});

describe("usedFilesPlugin: parse failures and roots", () => {
	test("a file that cannot be parsed is left unchanged, and the run records that it has no lists", () => {
		const directory = mkdtempSync(path.join(tmpdir(), "used-test-"));
		const plugin = testPlugin(directory);
		expect(
			plugin.transform("function (", "/repo/apps/web/src/bad.ts")
		).toBeNull();
		expect(
			readFileSync(path.join(directory, "parse-failure.txt"), "utf8")
		).toContain("apps/web/src/bad.ts");
	});

	test("a repository root given with a trailing slash still matches its files", () => {
		process.env.JOS_USED_FILES_DIR = "/run";
		const { plugin } = configured(
			usedFilesPlugin({ repositoryRoot: "/repo/" })
		);
		const transformed = plugin.transform(
			"export const a = () => 1;",
			"/repo/apps/web/src/a.ts"
		);
		expect(transformed.code).toContain('"apps/web/src/a.ts"');
	});
});

const RECORD_KEY = Symbol.for("jos.used-files");

/** Evaluates instrumented module code as a body; `exports` names what it returns. */
function moduleOf(code, exports = "undefined", params = []) {
	return runInThisContext(
		`((${params.join(",")}) => {\n${code}\nreturn ${exports};\n})`
	);
}

/** Starts a worker afresh: the first module body makes the record. */
function freshWorker() {
	process[RECORD_KEY] = undefined;
}

/** Opens a test file's list on the worker's record, as its announcement does. */
function openFile() {
	const record = process[RECORD_KEY];
	const sink = {
		used: new Set(record.base.used),
		ran: new Set([...record.base.ran, ...record.loadRan]),
	};
	record.started = true;
	record.file = sink;
	record.current = {};
	return sink;
}

describe("instrumentSource: functions that run while modules load", () => {
	test("a function that a module calls while it loads is kept for every later file", () => {
		freshWorker();
		const out = instrumentSource(
			"function value() { return 1; }\nconst loaded = value();",
			{ mark: "apps/web/src/a.ts" }
		);
		moduleOf(out)();
		const first = openFile();
		expect([...first.ran]).toEqual(["apps/web/src/a.ts"]);
		process[RECORD_KEY].file = undefined;
		process[RECORD_KEY].started = true;
		const second = openFile();
		expect(second.ran.has("apps/web/src/a.ts")).toBe(true);
		freshWorker();
	});

	test("a function that another module calls at its load counts for the worker", () => {
		freshWorker();
		const exporter = instrumentSource("function make() { return 2; }", {
			mark: "apps/web/src/a.ts",
		});
		const made = moduleOf(exporter, "make")();
		const importer = instrumentSource("const value = make();", {
			mark: "apps/web/src/b.ts",
		});
		const sink = openFile();
		process[RECORD_KEY].file = sink;
		moduleOf(importer, "value", ["make"])(made);
		expect(sink.ran.has("apps/web/src/a.ts")).toBe(true);
		expect(process[RECORD_KEY].loadRan.has("apps/web/src/a.ts")).toBe(true);
		freshWorker();
	});

	test("a function a test body calls first, and a module that calls it at load later, is still kept", () => {
		freshWorker();
		const exporter = instrumentSource("function make() { return 3; }", {
			mark: "apps/web/src/a.ts",
		});
		const made = moduleOf(exporter, "make")();
		openFile();
		const record = process[RECORD_KEY];
		made();
		expect(record.file.ran.has("apps/web/src/a.ts")).toBe(true);
		record.file = undefined;
		const importer = instrumentSource("const value = make();", {
			mark: "apps/web/src/b.ts",
		});
		const next = openFile();
		expect(next.ran.has("apps/web/src/a.ts")).toBe(false);
		moduleOf(importer, "value", ["make"])(made);
		expect(next.ran.has("apps/web/src/a.ts")).toBe(true);
		freshWorker();
	});
});

describe("instrumentSource: what a module and a throw leave in the record", () => {
	test("a module that only holds values is used by its top level, and no function of it is ran", () => {
		freshWorker();
		const out = instrumentSource("const size = 3;", {
			mark: "apps/web/src/plain.ts",
		});
		moduleOf(out)();
		const sink = openFile();
		expect(sink.used.has("apps/web/src/plain.ts")).toBe(true);
		expect(sink.ran.has("apps/web/src/plain.ts")).toBe(false);
		freshWorker();
	});

	test("a module that throws while it loads leaves the counter high, so its functions still count for the worker", () => {
		freshWorker();
		const thrower = instrumentSource(
			"function value() { return 4; }\nthrow new Error('boom');",
			{ mark: "apps/web/src/thrower.ts" }
		);
		expect(() => moduleOf(thrower)()).toThrow("boom");
		const later = instrumentSource("function other() { return 5; }", {
			mark: "apps/web/src/later.ts",
		});
		const other = moduleOf(later, "other")();
		const sink = openFile();
		other();
		expect(process[RECORD_KEY].loading).toBe(1);
		expect(sink.ran.has("apps/web/src/later.ts")).toBe(true);
		freshWorker();
	});

	test("a module without any statement adds nothing to the counter", () => {
		freshWorker();
		const empty = instrumentSource("// nothing here\n", {
			mark: "apps/web/src/empty.ts",
		});
		moduleOf(empty)();
		expect(process[RECORD_KEY]?.loading ?? 0).toBe(0);
		freshWorker();
	});
});
