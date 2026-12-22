import { describe, expect, spyOn, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
	symlinkSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import path from "node:path";

import { buildGraph } from "./graph.ts";
import { createPassRecord, type PassRecordOptions } from "./passed.ts";
import { removeLeftovers } from "./passedStore.ts";
import {
	temporaryDirectory,
	writeRepository as writeRepositoryAt,
} from "./testRepository.ts";
import type { WorkspacePackage } from "./workspaces.ts";

const DAY_MS = 86_400_000;
const NOON = Date.parse("2026-12-20T12:00:00Z");
const RUNTIME = {
	bun: "1.4.2",
	node: "v24.0.0",
	platform: "linux",
	arch: "x64",
};
const PACKAGE: WorkspacePackage = {
	dir: "pkg",
	name: "@t/pkg",
	testScript: "vitest run",
	supportsFileArgs: true,
	exportsMap: new Map(),
	wildcardExports: [],
	workspaceDeps: new Set(),
};

const A_TEST = "pkg/src/a.test.ts";
const UNRELATED_TEST = "pkg/src/unrelated.test.ts";
const B_TEST = "pkg/convex/b.test.ts";
const M1 = "pkg/convex/m1.ts";
const M2 = "pkg/convex/m2.ts";
const M3 = "pkg/convex/m3.ts";
const H1 = "pkg/convex/h1.ts";
const H2 = "pkg/convex/h2.ts";

const CONVEX_TEST = [
	'import { convexTest } from "convex-test";',
	'const modules = import.meta.glob("./*.ts");',
	"export const backend = convexTest(schema, modules);",
	"",
].join("\n");

function graphOf(): {
	dependencies: Map<string, Set<string>>;
	globDependencies: Map<string, Set<string>>;
} {
	return {
		dependencies: new Map([
			[A_TEST, new Set(["pkg/src/a.ts"])],
			["pkg/src/a.ts", new Set()],
			[UNRELATED_TEST, new Set(["pkg/src/unrelated.ts"])],
			["pkg/src/unrelated.ts", new Set()],
			[B_TEST, new Set()],
			[M1, new Set([H1])],
			[H1, new Set()],
			[M2, new Set()],
		]),
		globDependencies: new Map([[B_TEST, new Set([M1, M2])]]),
	};
}

/** Runs git with a test identity, without signing: the machine signs every commit. */
function git(cwd: string, args: string[]) {
	const gitBinary = Bun.which("git") ?? "/usr/bin/git";
	return spawnSync(
		gitBinary,
		[
			"-C",
			cwd,
			"-c",
			"user.name=test",
			"-c",
			"user.email=test@example.com",
			"-c",
			"commit.gpgsign=false",
			...args,
		],
		{ encoding: "utf8" }
	);
}

function fixture(
	overrides: Record<string, string | null> = {}
): Record<string, string> {
	const files: Record<string, string> = {
		"package.json": '{"name":"root"}\n',
		"bun.lock": "lock v1\n",
		"turbo.json": "{}\n",
		"node_modules/.bun/pkg@1.0.0/package.json": "{}\n",
		"pkg/package.json": '{"name":"@t/pkg"}\n',
		"pkg/vitest.config.ts":
			'export default { test: { setupFiles: ["./test-stubs/setup.ts"] } };\n',
		"pkg/test-stubs/setup.ts": "export const setup = 1;\n",
		"pkg/src/a.ts": "export const a = 1;\n",
		"pkg/src/a.test.ts":
			'import { a } from "./a.ts";\nexport const t = a;\n',
		"pkg/src/unrelated.ts": "export const u = 1;\n",
		"pkg/src/unrelated.test.ts":
			'import { u } from "./unrelated.ts";\nexport const v = u;\n',
		[B_TEST]: CONVEX_TEST,
		[M1]: 'import { h } from "./h1.ts";\nexport const m1 = h;\n',
		[H1]: "export const h = 1;\n",
		[M2]: "export const m2 = 2;\n",
	};
	const merged = { ...files, ...overrides };
	return Object.fromEntries(
		Object.entries(merged).filter(([, content]) => content !== null)
	) as Record<string, string>;
}

function writeRepository(files: Record<string, string>): string {
	return writeRepositoryAt(files, "jos-pass-record-");
}

function recorderFor(root: string, options: Partial<PassRecordOptions> = {}) {
	const graph = graphOf();
	return createPassRecord({
		repositoryRoot: root,
		dependencies: graph.dependencies,
		globDependencies: graph.globDependencies,
		workspaces: [PACKAGE],
		barrels: new Set(),
		broadDependencies: new Map(),
		mockCandidates: new Map(),
		directory: path.join(root, ".store"),
		environment: {},
		runtime: RUNTIME,
		now: () => NOON,
		...options,
	});
}

type Recorder = ReturnType<typeof recorderFor>;

/** A recorder whose graph is read from the repository, as the runner builds it. */
function recorderOverGraph(root: string) {
	const graph = buildGraph(root, [PACKAGE]);
	return createPassRecord({
		repositoryRoot: root,
		dependencies: graph.dependencies,
		globDependencies: graph.globDependencies,
		workspaces: [PACKAGE],
		barrels: graph.barrels,
		broadDependencies: graph.broadDependencies,
		mockCandidates: graph.mockCandidates,
		directory: path.join(root, ".store"),
		environment: {},
		runtime: RUNTIME,
		now: () => NOON,
	});
}

/** One pass of one test: snapshot before, record after, as the runner does. */
function passOnce(
	recorder: Recorder,
	testFile: string,
	ranFiles: string[] = []
): void {
	recorder.snapshot([testFile]);
	recorder.record([{ testFile, ranFiles }]);
}

function scenario(overrides: Record<string, string | null> = {}) {
	const root = writeRepository(fixture(overrides));
	const recorder = recorderFor(root);
	passOnce(recorder, A_TEST);
	return { root, recorder };
}

function storeDirectoryOf(root: string, testFile: string): string {
	return path.join(
		root,
		".store",
		createHash("sha256").update(testFile).digest("hex")
	);
}

describe("a recorded pass stays valid until a file it depends on changes", () => {
	test("it holds while nothing changed", () => {
		const { recorder } = scenario();
		expect(recorder.hasPassed(A_TEST)).toBe(true);
	});

	test("the test file", () => {
		const { root, recorder } = scenario();
		writeFileSync(path.join(root, A_TEST), "export const t = 2;\n");
		expect(recorder.hasPassed(A_TEST)).toBe(false);
	});

	test.each([
		["a helper in its closure", "pkg/src/a.ts", "export const a = 2;\n"],
		["the package config", "pkg/vitest.config.ts", "export default {};\n"],
		[
			"the setup file named by the config",
			"pkg/test-stubs/setup.ts",
			"export const setup = 2;\n",
		],
	])("%s invalidates the pass", (_label, file, content) => {
		const { root, recorder } = scenario();
		writeFileSync(path.join(root, file), content);
		expect(recorder.hasPassed(A_TEST)).toBe(false);
	});

	test.each([
		['import type { A } from "./types.ts";', true],
		['import type {\n\tA,\n\tB,\n} from "./types.ts";', true],
		['import type * as Types from "./types.ts";', true],
		['export type { A } from "./types.ts";', true],
		['import { type A } from "./types.ts";', false],
		['import type { A } from "./types.ts";\nvi.mock("./types.ts");', false],
		['const paths = ["./types.ts"];', false],
		['export type B = string\nexport { one } from "./types.ts"', false],
	])("an edit of a file named by `%s` keeps the pass: %p", (line, isKept) => {
		const root = writeRepository(
			fixture({
				"pkg/src/a.ts": `${line}\nexport const a = 1;\n`,
				"pkg/src/types.ts":
					"export type A = 1;\nexport const one = 1;\n",
			})
		);
		passOnce(recorderFor(root), A_TEST);
		// A recorder keeps what it has read, so each question gets a new one, as each check does.
		expect(recorderFor(root).hasPassed(A_TEST)).toBe(true);
		writeFileSync(
			path.join(root, "pkg/src/types.ts"),
			"export type A = 1;\nexport const one = 2;\n"
		);
		expect(recorderFor(root).hasPassed(A_TEST)).toBe(isKept);
	});

	test("the lockfile and the root package.json", () => {
		const lock = scenario();
		writeFileSync(path.join(lock.root, "bun.lock"), "lock v2\n");
		expect(lock.recorder.hasPassed(A_TEST)).toBe(false);
		const rootPackage = scenario();
		writeFileSync(
			path.join(rootPackage.root, "package.json"),
			'{"name":"root","x":1}\n'
		);
		expect(rootPackage.recorder.hasPassed(A_TEST)).toBe(false);
	});

	test("a .env file that bun test loads", () => {
		const { root, recorder } = scenario();
		writeFileSync(path.join(root, "pkg/.env.test"), "VITE_X=1\n");
		expect(recorder.hasPassed(A_TEST)).toBe(false);
	});

	test("not an ignored .env.local: no test runner loads it", () => {
		const root = writeRepository(
			fixture({ ".gitignore": "node_modules\n.env.local\n" })
		);
		git(root, ["init", "-q"]);
		const recorder = recorderFor(root);
		passOnce(recorder, A_TEST);
		writeFileSync(path.join(root, "pkg/.env.local"), "VITE_X=1\n");
		expect(recorder.hasPassed(A_TEST)).toBe(true);
	});

	test("an environment variable the closure reads", () => {
		const root = writeRepository(
			fixture({
				"pkg/src/a.ts":
					"export const flag = process.env.JOS_TEST_FLAG;\n",
			})
		);
		passOnce(
			recorderFor(root, { environment: { JOS_TEST_FLAG: "1" } }),
			A_TEST
		);
		expect(
			recorderFor(root, {
				environment: { JOS_TEST_FLAG: "1" },
			}).hasPassed(A_TEST)
		).toBe(true);
		expect(
			recorderFor(root, {
				environment: { JOS_TEST_FLAG: "2" },
			}).hasPassed(A_TEST)
		).toBe(false);
		expect(recorderFor(root, { environment: {} }).hasPassed(A_TEST)).toBe(
			false
		);
	});

	test("the Bun and Node versions and the platform", () => {
		const { root } = scenario();
		expect(
			recorderFor(root, {
				runtime: { ...RUNTIME, bun: "1.5.0" },
			}).hasPassed(A_TEST)
		).toBe(false);
		expect(
			recorderFor(root, {
				runtime: { ...RUNTIME, node: "v25.0.0" },
			}).hasPassed(A_TEST)
		).toBe(false);
		expect(
			recorderFor(root, {
				runtime: { ...RUNTIME, arch: "arm64" },
			}).hasPassed(A_TEST)
		).toBe(false);
	});

	test("a pass recorded yesterday still skips today when no input changed, also for a test that reads the clock", () => {
		const clock = scenario({
			"pkg/src/a.ts": "export const now = Date.now();\n",
		});
		const tomorrow = recorderFor(clock.root, { now: () => NOON + DAY_MS });
		expect(tomorrow.hasPassed(A_TEST)).toBe(true);
		const plain = scenario();
		const plainTomorrow = recorderFor(plain.root, {
			now: () => NOON + DAY_MS,
		});
		expect(plainTomorrow.hasPassed(A_TEST)).toBe(true);
	});

	test("a file outside its closure does not invalidate it", () => {
		const { root, recorder } = scenario();
		writeFileSync(
			path.join(root, "pkg/src/unrelated.ts"),
			"export const u = 2;\n"
		);
		writeFileSync(path.join(root, UNRELATED_TEST), "export const v = 3;\n");
		expect(recorder.hasPassed(A_TEST)).toBe(true);
	});
});

describe("a test that can see outside state has no hash and is never recorded", () => {
	const hazards: [string, Record<string, string>][] = [
		[
			"a ?raw import of a file that does not exist",
			{
				[A_TEST]:
					'import raw from "./missing.txt?raw";\nexport const t = raw;\n',
			},
		],
		[
			"an import.meta.glob with a pattern that is not a literal",
			{
				[A_TEST]:
					'const pattern = "./*.ts";\nexport const files = import.meta.glob(pattern);\n',
			},
		],
		[
			"the whole process.env",
			{ "pkg/src/a.ts": "export const e = Object.keys(process.env);\n" },
		],
		[
			"a real fetch with no stub",
			{
				"pkg/src/a.ts":
					'export const f = () => fetch("https://example.com/x");\n',
			},
		],
		[
			"globalThis.fetch with no stub",
			{
				"pkg/src/a.ts":
					'export const f = () => globalThis.fetch("https://example.com/x");\n',
			},
		],
		[
			"window.fetch with no stub",
			{
				"pkg/src/a.ts":
					'export const f = () => window.fetch("https://example.com/x");\n',
			},
		],
		[
			"a namespace import of bun",
			{
				"pkg/src/a.ts":
					'import * as bun from "bun";\nexport const f = bun.file("y");\n',
			},
		],
		[
			"a whole-environment read after a lone backtick in a trailing comment",
			{
				"pkg/src/a.ts":
					"export const x = 1; // a lone ` in prose\nexport const e = Object.keys(process.env);\nexport const y = `t`;\n",
			},
		],
		[
			"a whole-environment read inside a template substitution",
			{
				"pkg/src/a.ts":
					"export const e = `${Object.keys(process.env)}`;\n",
			},
		],
		[
			"a socket opened inside a template substitution",
			{
				"pkg/src/a.ts":
					"export const s = `${new WebSocket('wss://example.com')}`;\n",
			},
		],
		[
			"a backtick inside a regular expression does not hide the code after it",
			{
				"pkg/src/a.ts":
					"export const r = /`/;\nexport const e = Object.keys(process.env);\n",
			},
		],
		[
			"a double slash inside a regular expression does not hide the code after it",
			{
				"pkg/src/a.ts":
					"export const u = /https?:\\/\\//; export const e = Object.keys(process.env);\n",
			},
		],
		[
			"the environment imported from bun",
			{
				"pkg/src/a.ts":
					'import { env } from "bun";\nexport const e = env;\n',
			},
		],
		[
			"process?.env, the optional-chained whole environment",
			{
				"pkg/src/a.ts": "export const e = Object.keys(process?.env);\n",
			},
		],
	];
	for (const [name, overrides] of hazards) {
		test(name, () => {
			const root = writeRepository(fixture(overrides));
			const recorder = recorderFor(root);
			passOnce(recorder, A_TEST);
			expect(recorder.hasPassed(A_TEST)).toBe(false);
		});
	}

	test("Date.now passed as a value does not end a pass from yesterday", () => {
		const root = writeRepository(
			fixture({
				"pkg/src/a.ts": "export const clock = [1].map(Date.now);\n",
			})
		);
		const recorder = recorderFor(root);
		passOnce(recorder, A_TEST);
		expect(
			recorderFor(root, { now: () => NOON + DAY_MS }).hasPassed(A_TEST)
		).toBe(true);
	});

	test("a closure file that is missing", () => {
		const root = writeRepository(fixture());
		const graph = graphOf();
		const recorder = recorderFor(root, {
			dependencies: new Map([
				...graph.dependencies,
				[A_TEST, new Set(["pkg/src/a.ts", "pkg/src/gone.ts"])],
			]),
		});
		passOnce(recorder, A_TEST);
		expect(recorder.hasPassed(A_TEST)).toBe(false);
	});

	test("a fetch that a closure file stubs is allowed", () => {
		const root = writeRepository(
			fixture({
				"pkg/src/a.ts":
					'export const f = () => fetch("https://example.com/x");\n',
				[A_TEST]:
					'import { vi } from "vitest";\nvi.stubGlobal("fetch", async () => new Response("{}"));\nexport const t = 1;\n',
			})
		);
		const recorder = recorderFor(root);
		passOnce(recorder, A_TEST);
		expect(recorder.hasPassed(A_TEST)).toBe(true);
	});

	test("an import.meta.glob that goes to convex-test is allowed", () => {
		const root = writeRepository(fixture());
		const recorder = recorderFor(root);
		passOnce(recorder, B_TEST, [M1]);
		expect(recorder.hasPassed(B_TEST)).toBe(true);
	});

	test("a glob that a helper spreads into convex-test is allowed", () => {
		const helper = [
			'import { convexTest } from "convex-test";',
			"const modules = Object.fromEntries(",
			'\tObject.entries(import.meta.glob("../convex/*.ts")).map(([p, load]) => [p, load])',
			");",
			"export const backend = () => convexTest(schema, modules);",
			"",
		].join("\n");
		const root = writeRepository(
			fixture({
				[B_TEST]:
					'import { backend } from "./helper.ts";\nexport const t = backend;\n',
				"pkg/convex/helper.ts": helper,
			})
		);
		const recorder = recorderFor(root);
		passOnce(recorder, B_TEST, [M1]);
		expect(recorder.hasPassed(B_TEST)).toBe(true);
	});
});

describe("files a test reads as inputs", () => {
	const RAW_TEST =
		'import raw from "./data.txt?raw";\nexport const t = raw;\n';
	const LAZY_GLOB_TEST =
		'export const files = import.meta.glob("./lazy/*.ts");\nexport const t = 1;\n';

	test("a ?raw import that resolves is hashed: its content can change the result", () => {
		const root = writeRepository(
			fixture({ [A_TEST]: RAW_TEST, "pkg/src/data.txt": "one\n" })
		);
		const recorder = recorderFor(root);
		passOnce(recorder, A_TEST);
		expect(recorder.hasPassed(A_TEST)).toBe(true);
		writeFileSync(path.join(root, "pkg/src/data.txt"), "two\n");
		recorder.snapshot([A_TEST]);
		expect(recorder.hasPassed(A_TEST)).toBe(false);
	});

	test("a ?url import that resolves is hashed too", () => {
		const root = writeRepository(
			fixture({
				[A_TEST]:
					'import url from "./logo.svg?url";\nexport const t = url;\n',
				"pkg/src/logo.svg": "<svg/>\n",
			})
		);
		const recorder = recorderFor(root);
		passOnce(recorder, A_TEST);
		expect(recorder.hasPassed(A_TEST)).toBe(true);
		writeFileSync(path.join(root, "pkg/src/logo.svg"), "<svg>1</svg>\n");
		recorder.snapshot([A_TEST]);
		expect(recorder.hasPassed(A_TEST)).toBe(false);
	});

	test("a lazy glob that convex-test does not get: its matches are hashed", () => {
		const root = writeRepository(
			fixture({
				[A_TEST]: LAZY_GLOB_TEST,
				"pkg/src/lazy/one.ts": "export const one = 1;\n",
				"pkg/src/lazy/two.ts": "export const two = 2;\n",
			})
		);
		const recorder = recorderFor(root);
		passOnce(recorder, A_TEST);
		expect(recorder.hasPassed(A_TEST)).toBe(true);
		writeFileSync(
			path.join(root, "pkg/src/lazy/two.ts"),
			"export const two = 3;\n"
		);
		recorder.snapshot([A_TEST]);
		expect(recorder.hasPassed(A_TEST)).toBe(false);
	});

	test("a lazy glob: a new file that the pattern matches changes the result", () => {
		const root = writeRepository(
			fixture({
				[A_TEST]: LAZY_GLOB_TEST,
				"pkg/src/lazy/one.ts": "export const one = 1;\n",
			})
		);
		const recorder = recorderFor(root);
		passOnce(recorder, A_TEST);
		writeFileSync(
			path.join(root, "pkg/src/lazy/new.ts"),
			"export const n = 1;\n"
		);
		recorder.snapshot([A_TEST]);
		expect(recorder.hasPassed(A_TEST)).toBe(false);
	});

	test("a lazy glob: a file the pattern does not match does not change the result", () => {
		const root = writeRepository(
			fixture({
				[A_TEST]: LAZY_GLOB_TEST,
				"pkg/src/lazy/one.ts": "export const one = 1;\n",
			})
		);
		const recorder = recorderFor(root);
		passOnce(recorder, A_TEST);
		writeFileSync(
			path.join(root, "pkg/src/other.ts"),
			"export const o = 1;\n"
		);
		recorder.snapshot([A_TEST]);
		expect(recorder.hasPassed(A_TEST)).toBe(true);
	});
});

describe("the fetch guard in the setup file", () => {
	const FETCH_CALLER =
		'export const f = () => fetch("https://example.com/x");\n';
	const GUARDED_SETUP =
		"export const refuse = (input: unknown) => Promise.reject(new Error(String(input)));\nglobalThis.fetch = refuse as typeof fetch;\n";

	test("a setup file that replaces fetch lets a test that calls fetch be hashed", () => {
		const root = writeRepository(
			fixture({
				"pkg/src/a.ts": FETCH_CALLER,
				"pkg/test-stubs/setup.ts": GUARDED_SETUP,
			})
		);
		const recorder = recorderFor(root);
		passOnce(recorder, A_TEST);
		expect(recorder.hasPassed(A_TEST)).toBe(true);
	});

	test("removing the guard from the setup file brings the fetch rule back", () => {
		const root = writeRepository(
			fixture({
				"pkg/src/a.ts": FETCH_CALLER,
				"pkg/test-stubs/setup.ts": GUARDED_SETUP,
			})
		);
		const recorder = recorderFor(root);
		passOnce(recorder, A_TEST);
		expect(recorder.hasPassed(A_TEST)).toBe(true);
		writeFileSync(
			path.join(root, "pkg/test-stubs/setup.ts"),
			"export const setup = 1;\n"
		);
		recorder.snapshot([A_TEST]);
		expect(recorder.hasPassed(A_TEST)).toBe(false);
	});
});

describe("glob modules", () => {
	test("a glob file the run did not load may change; a file the run loaded and the closure does not hold may not", () => {
		const root = writeRepository(fixture());
		const recorder = recorderFor(root);
		passOnce(recorder, B_TEST, [M1, H1, "pkg/src/a.ts"]);
		writeFileSync(path.join(root, M2), "export const m2 = 3;\n");
		expect(recorderFor(root).hasPassed(B_TEST)).toBe(true);
		writeFileSync(path.join(root, "pkg/src/a.ts"), "export const a = 3;\n");
		expect(recorderFor(root).hasPassed(B_TEST)).toBe(false);
	});

	test("a glob module that changed invalidates the pass", () => {
		const root = writeRepository(fixture());
		const recorder = recorderFor(root);
		passOnce(recorder, B_TEST, [M1]);
		writeFileSync(path.join(root, M1), "export const m1 = 9;\n");
		expect(recorder.hasPassed(B_TEST)).toBe(false);
	});

	test("a static import of a glob module that changed invalidates the pass", () => {
		const root = writeRepository(fixture());
		const recorder = recorderFor(root);
		passOnce(recorder, B_TEST, [M1]);
		writeFileSync(path.join(root, H1), "export const h = 2;\n");
		expect(recorder.hasPassed(B_TEST)).toBe(false);
	});

	test("a glob module that got a new import invalidates the pass", () => {
		const root = writeRepository(fixture());
		passOnce(recorderFor(root), B_TEST, [M1]);
		writeFileSync(path.join(root, H2), "export const h2 = 1;\n");
		writeFileSync(
			path.join(root, M1),
			'import { h } from "./h1.ts";\nimport { h2 } from "./h2.ts";\nexport const m1 = h + h2;\n'
		);
		const graph = graphOf();
		const today = recorderFor(root, {
			dependencies: new Map([
				...graph.dependencies,
				[M1, new Set([H1, H2])],
				[H2, new Set()],
			]),
		});
		expect(today.hasPassed(B_TEST)).toBe(false);
	});

	test("a glob file the test did not use can change (still passed)", () => {
		const root = writeRepository(fixture());
		const recorder = recorderFor(root);
		passOnce(recorder, B_TEST, [M1]);
		writeFileSync(path.join(root, M2), "export const m2 = 3;\n");
		expect(recorder.hasPassed(B_TEST)).toBe(true);
	});

	test("a new backend file the glob matches (still passed)", () => {
		const root = writeRepository(
			fixture({ [M3]: "export const m3 = 1;\n" })
		);
		const recorder = recorderFor(root);
		passOnce(recorder, B_TEST, [M1]);
		const graph = graphOf();
		const today = recorderFor(root, {
			globDependencies: new Map([[B_TEST, new Set([M1, M2, M3])]]),
			dependencies: graph.dependencies,
		});
		expect(today.hasPassed(B_TEST)).toBe(true);
	});

	test("a stored module that was deleted makes the entry useless", () => {
		const root = writeRepository(fixture());
		passOnce(recorderFor(root), B_TEST, [M1]);
		rmSync(path.join(root, M1));
		const graph = graphOf();
		const today = recorderFor(root, {
			dependencies: new Map([...graph.dependencies, [M1, new Set()]]),
			globDependencies: new Map([[B_TEST, new Set([M2])]]),
		});
		expect(today.hasPassed(B_TEST)).toBe(false);
	});

	test("a stored module that no glob reaches any more makes the entry useless", () => {
		const root = writeRepository(fixture());
		passOnce(recorderFor(root), B_TEST, [M1]);
		const today = recorderFor(root, {
			globDependencies: new Map([[B_TEST, new Set([M2])]]),
		});
		expect(today.hasPassed(B_TEST)).toBe(false);
	});
});

describe("snapshot and record", () => {
	test("an edit during the run means no record", () => {
		const root = writeRepository(fixture());
		const recorder = recorderFor(root);
		recorder.snapshot([B_TEST]);
		writeFileSync(path.join(root, M1), "export const m1 = 5;\n");
		recorder.record([{ testFile: B_TEST, ranFiles: [M1] }]);
		expect(recorder.hasPassed(B_TEST)).toBe(false);
	});

	test("no snapshot means no record", () => {
		const root = writeRepository(fixture());
		const recorder = recorderFor(root);
		recorder.record([{ testFile: A_TEST, ranFiles: [] }]);
		expect(recorder.hasPassed(A_TEST)).toBe(false);
	});

	test("at most eight entries per test: the newest are kept", () => {
		const root = writeRepository(
			fixture({
				"pkg/src/a.ts":
					"export const flag = process.env.JOS_TEST_FLAG;\n",
			})
		);
		for (let index = 0; index < 10; index += 1) {
			passOnce(
				recorderFor(root, {
					environment: { JOS_TEST_FLAG: String(index) },
				}),
				A_TEST
			);
		}
		const directory = storeDirectoryOf(root, A_TEST);
		expect(
			readdirSync(directory).filter((name) => name.endsWith(".json"))
				.length
		).toBe(8);
		expect(
			recorderFor(root, {
				environment: { JOS_TEST_FLAG: "9" },
			}).hasPassed(A_TEST)
		).toBe(true);
		expect(
			recorderFor(root, {
				environment: { JOS_TEST_FLAG: "0" },
			}).hasPassed(A_TEST)
		).toBe(false);
	});

	test("a damaged entry counts as absent", () => {
		const { root, recorder } = scenario();
		const directory = storeDirectoryOf(root, A_TEST);
		for (const name of readdirSync(directory)) {
			writeFileSync(path.join(directory, name), "{not json");
		}
		expect(() => recorder.hasPassed(A_TEST)).not.toThrow();
		expect(recorder.hasPassed(A_TEST)).toBe(false);
	});

	test("an entry written for another test is ignored", () => {
		const { root, recorder } = scenario();
		const directory = storeDirectoryOf(root, A_TEST);
		const [name] = readdirSync(directory);
		const entry = JSON.parse(
			readFileSync(path.join(directory, name), "utf8")
		) as Record<string, unknown>;
		writeFileSync(
			path.join(directory, name),
			JSON.stringify({ ...entry, test: UNRELATED_TEST })
		);
		expect(recorder.hasPassed(A_TEST)).toBe(false);
	});
});

describe("storage", () => {
	test("a second worktree sees the record", () => {
		const main = writeRepository(fixture());
		expect(git(main, ["init", "-q"]).status).toBe(0);
		expect(
			git(main, ["commit", "-q", "--allow-empty", "-m", "init"]).status
		).toBe(0);
		const worktree = path.join(temporaryDirectory("jos-pass-wt-"), "wt");
		expect(git(main, ["worktree", "add", "-q", worktree]).status).toBe(0);
		for (const [file, content] of Object.entries(fixture())) {
			mkdirSync(path.dirname(path.join(worktree, file)), {
				recursive: true,
			});
			writeFileSync(path.join(worktree, file), content);
		}
		const graph = graphOf();
		const options = {
			dependencies: graph.dependencies,
			globDependencies: graph.globDependencies,
			workspaces: [PACKAGE],
			environment: {},
			runtime: RUNTIME,
			now: () => NOON,
			barrels: new Set<string>(),
			broadDependencies: new Map<string, Set<string>>(),
			mockCandidates: new Map(),
		};
		const mainRecord = createPassRecord({
			...options,
			repositoryRoot: main,
		});
		const worktreeRecord = createPassRecord({
			...options,
			repositoryRoot: worktree,
		});
		expect(worktreeRecord.hasPassed(A_TEST)).toBe(false);
		passOnce(mainRecord, A_TEST);
		expect(worktreeRecord.hasPassed(A_TEST)).toBe(true);
	});

	test("prune removes test directories untouched for 30 days, at most once a day", () => {
		const root = writeRepository(fixture());
		const store = path.join(root, ".store");
		const recorder = recorderFor(root, { directory: store, now: Date.now });
		passOnce(recorder, A_TEST);
		passOnce(recorder, UNRELATED_TEST);
		const old = new Date(Date.now() - 31 * DAY_MS);
		const oldDirectory = storeDirectoryOf(root, A_TEST);
		utimesSync(oldDirectory, old, old);
		recorder.prune();
		expect(existsSync(oldDirectory)).toBe(false);
		expect(existsSync(storeDirectoryOf(root, UNRELATED_TEST))).toBe(true);

		passOnce(recorder, A_TEST);
		const again = storeDirectoryOf(root, A_TEST);
		utimesSync(again, old, old);
		recorder.prune();
		expect(existsSync(again)).toBe(true);
	});

	test("two writers at once leave whole entries and no temporary files", async () => {
		const root = writeRepository(fixture());
		const store = path.join(root, ".store");
		const scriptDirectory = temporaryDirectory("jos-pass-writers-");
		const script = path.join(scriptDirectory, "writer.ts");
		writeFileSync(
			script,
			[
				`import { createPassRecord } from ${JSON.stringify(path.resolve(import.meta.dir, "passed.ts"))};`,
				"const record = createPassRecord({",
				`\trepositoryRoot: ${JSON.stringify(root)},`,
				`\tdependencies: new Map([[${JSON.stringify(A_TEST)}, new Set(["pkg/src/a.ts"])], ["pkg/src/a.ts", new Set()]]),`,
				"\tglobDependencies: new Map(),",
				"\tworkspaces: [],",
				"\tbarrels: new Set(),",
				"\tbroadDependencies: new Map(),",
				"\tmockCandidates: new Map(),",
				`\tdirectory: ${JSON.stringify(store)},`,
				"\tenvironment: {},",
				'\truntime: { bun: "", node: "", platform: "", arch: "" },',
				"\tnow: () => 0,",
				"});",
				`for (let index = 0; index < 20; index += 1) {`,
				`\trecord.snapshot([${JSON.stringify(A_TEST)}]);`,
				`\trecord.record([{ testFile: ${JSON.stringify(A_TEST)}, ranFiles: [] }]);`,
				"}",
				"",
			].join("\n")
		);
		const children = ["a", "b"].map(() =>
			Bun.spawn(["bun", script], { stdout: "ignore", stderr: "pipe" })
		);
		const codes = await Promise.all(children.map((child) => child.exited));
		expect(codes).toEqual([0, 0]);
		const directory = storeDirectoryOf(root, A_TEST);
		const names = readdirSync(directory);
		expect(names.filter((name) => name.endsWith(".tmp"))).toEqual([]);
		expect(names.length).toBe(1);
		const parsed = JSON.parse(
			readFileSync(path.join(directory, names[0] ?? ""), "utf8")
		) as { test: string };
		expect(parsed.test).toBe(A_TEST);
	});

	test("a file system error is not a pass and does not throw", () => {
		const root = writeRepository(fixture());
		const blocker = path.join(root, "not-a-directory");
		writeFileSync(blocker, "x");
		const recorder = recorderFor(root, {
			directory: path.join(blocker, "store"),
		});
		expect(() => {
			passOnce(recorder, A_TEST);
		}).not.toThrow();
		expect(() => {
			recorder.prune();
		}).not.toThrow();
		expect(recorder.hasPassed(A_TEST)).toBe(false);
	});

	test("an unknown test has no pass", () => {
		const { recorder } = scenario();
		expect(recorder.hasPassed("pkg/src/unknown.test.ts")).toBe(false);
	});
});

describe("reads after an edit", () => {
	test("hasPassed sees an edit made after an earlier call on the same record", () => {
		const { root, recorder } = scenario();
		expect(recorder.hasPassed(A_TEST)).toBe(true);
		writeFileSync(path.join(root, "pkg/src/a.ts"), "export const a = 3;\n");
		recorder.snapshot([A_TEST]);
		expect(recorder.hasPassed(A_TEST)).toBe(false);
	});
});

const UPSTREAM: WorkspacePackage = {
	dir: "up",
	name: "@t/up",
	testScript: undefined,
	supportsFileArgs: false,
	exportsMap: new Map(),
	wildcardExports: [],
	workspaceDeps: new Set(["@t/config"]),
};
const CONFIG: WorkspacePackage = {
	dir: "cfg",
	name: "@t/config",
	testScript: undefined,
	supportsFileArgs: false,
	exportsMap: new Map(),
	wildcardExports: [],
	workspaceDeps: new Set(),
};
const PACKAGE_WITH_UPSTREAM: WorkspacePackage = {
	...PACKAGE,
	workspaceDeps: new Set(["@t/up"]),
};

function upstreamFixture(
	overrides: Record<string, string | null> = {}
): Record<string, string> {
	return fixture({
		"up/package.json": '{"name":"@t/up"}\n',
		"up/src/x.ts": "export const x = 1;\n",
		"up/assets/data.txt": "data v1\n",
		"up/README.md": "docs v1\n",
		"cfg/package.json": '{"name":"@t/config"}\n',
		"cfg/base.json": '{"compilerOptions":{"strict":true}}\n',
		"up/tsconfig.json": '{"extends":"./tsconfig.base.json"}\n',
		"up/tsconfig.base.json": '{"extends":"@t/config/base.json"}\n',
		...overrides,
	});
}

describe("non-code assets and upstream config are inputs of the package's tests", () => {
	test("a non-code asset of the test's own package: content, a new file and a deleted file invalidate", () => {
		for (const edit of ["change", "add", "delete"] as const) {
			const root = writeRepository(
				fixture({ "pkg/assets/logo.txt": "v1\n" })
			);
			passOnce(recorderFor(root), A_TEST);
			if (edit === "change") {
				writeFileSync(path.join(root, "pkg/assets/logo.txt"), "v2\n");
			} else if (edit === "add") {
				writeFileSync(path.join(root, "pkg/assets/new.txt"), "new\n");
			} else {
				rmSync(path.join(root, "pkg/assets/logo.txt"));
			}
			expect(recorderFor(root).hasPassed(A_TEST)).toBe(false);
		}
	});

	test.each([
		[
			"a non-code asset of an upstream workspace package",
			"up/assets/data.txt",
			"data v2\n",
			false,
		],
		[
			"a doc file of an upstream package",
			"up/README.md",
			"docs v2\n",
			true,
		],
		[
			"a dependency's package.json",
			"up/package.json",
			'{"name":"@t/up","x":1}\n',
			false,
		],
	])(
		"%s: the pass holds only when the file does not count as an input",
		(_label, file, content, holds) => {
			const root = writeRepository(upstreamFixture());
			const options = {
				workspaces: [PACKAGE_WITH_UPSTREAM, UPSTREAM, CONFIG],
			};
			passOnce(recorderFor(root, options), A_TEST);
			writeFileSync(path.join(root, file), content);
			expect(recorderFor(root, options).hasPassed(A_TEST)).toBe(holds);
		}
	);

	test("a git-ignored asset does not invalidate the pass", () => {
		const root = writeRepository(
			fixture({ ".gitignore": "*.log\n", "pkg/build.log": "log v1\n" })
		);
		git(root, ["init", "-q"]);
		const options = { workspaces: [PACKAGE] };
		passOnce(recorderFor(root, options), A_TEST);
		writeFileSync(path.join(root, "pkg/build.log"), "log v2\n");
		expect(recorderFor(root, options).hasPassed(A_TEST)).toBe(true);
	});

	test("a dependency's tsconfig that extends a relative file, and a base config named by package, invalidate the pass", () => {
		for (const [file, content] of [
			["up/tsconfig.json", '{"extends":"./tsconfig.base.json","x":1}\n'],
			[
				"up/tsconfig.base.json",
				'{"extends":"@t/config/base.json","x":1}\n',
			],
			["cfg/base.json", '{"compilerOptions":{"strict":false}}\n'],
		] as const) {
			const root = writeRepository(upstreamFixture());
			const options = {
				workspaces: [PACKAGE_WITH_UPSTREAM, UPSTREAM, CONFIG],
			};
			passOnce(recorderFor(root, options), A_TEST);
			writeFileSync(path.join(root, file), content);
			expect(recorderFor(root, options).hasPassed(A_TEST)).toBe(false);
		}
	});
});

function appendTo(root: string, file: string): void {
	const text = readFileSync(path.join(root, file), "utf8");
	writeFileSync(path.join(root, file), `${text}/* edited */\n`);
}

describe("styles and imported assets are inputs of the tests that reach them, not of every test", () => {
	const STYLED_TEST = "pkg/src/styled.test.ts";
	const IMPORTING_TEST = "pkg/src/logo.test.ts";
	const THEME = "pkg/src/theme.scss";
	const TOKENS = "pkg/src/tokens.scss";
	const LOGO = "pkg/src/logo.txt";
	const UNUSED_STYLE = "pkg/src/unused.scss";
	const UNUSED_ASSET = "pkg/src/unused.txt";

	function styledFixture(): Record<string, string> {
		return fixture({
			[STYLED_TEST]: 'import "./theme.scss";\nexport const s = 1;\n',
			[IMPORTING_TEST]:
				'import logo from "./logo.txt";\nexport const l = logo;\n',
			[THEME]: '@use "./tokens";\n',
			[TOKENS]: "$gap: 4px;\n",
			[LOGO]: "logo v1\n",
			[UNUSED_STYLE]: "$unused: 1px;\n",
			[UNUSED_ASSET]: "unused v1\n",
		});
	}

	/** The shared graph plus the imports of the styled fixture: a test imports a style, a style uses another, a test imports an asset. */
	function styledRecorder(root: string) {
		const dependencies = new Map(graphOf().dependencies);
		dependencies.set(STYLED_TEST, new Set([THEME]));
		dependencies.set(THEME, new Set([TOKENS]));
		dependencies.set(IMPORTING_TEST, new Set([LOGO]));
		return recorderFor(root, { dependencies });
	}

	test("a style that no test reaches does not end any pass", () => {
		const root = writeRepository(styledFixture());
		passOnce(styledRecorder(root), A_TEST);
		appendTo(root, UNUSED_STYLE);
		expect(styledRecorder(root).hasPassed(A_TEST)).toBe(true);
	});

	test("a style that a test reaches, directly or through @use, ends that test's pass", () => {
		for (const file of [THEME, TOKENS]) {
			const root = writeRepository(styledFixture());
			passOnce(styledRecorder(root), STYLED_TEST);
			appendTo(root, file);
			expect(styledRecorder(root).hasPassed(STYLED_TEST)).toBe(false);
		}
	});

	test("a style that another test imports keeps the pass of a test that does not reach it", () => {
		const root = writeRepository(styledFixture());
		passOnce(styledRecorder(root), A_TEST);
		appendTo(root, THEME);
		expect(styledRecorder(root).hasPassed(A_TEST)).toBe(true);
	});

	test("an imported asset ends the pass of the test that imports it and keeps the pass of one that does not", () => {
		const root = writeRepository(styledFixture());
		const recorder = styledRecorder(root);
		passOnce(recorder, IMPORTING_TEST);
		passOnce(recorder, A_TEST);
		writeFileSync(path.join(root, LOGO), "logo v2\n");
		expect(styledRecorder(root).hasPassed(IMPORTING_TEST)).toBe(false);
		expect(styledRecorder(root).hasPassed(A_TEST)).toBe(true);
	});

	test("an asset that nothing imports still ends every pass", () => {
		const root = writeRepository(styledFixture());
		passOnce(styledRecorder(root), A_TEST);
		appendTo(root, UNUSED_ASSET);
		expect(styledRecorder(root).hasPassed(A_TEST)).toBe(false);
	});
});

describe("installed packages are inputs of every pass", () => {
	test("a package that nothing uses does not end the pass", () => {
		const root = writeRepository(fixture());
		passOnce(recorderFor(root), A_TEST);
		mkdirSync(path.join(root, "node_modules/.bun/new@2.0.0"), {
			recursive: true,
		});
		writeFileSync(
			path.join(root, "node_modules/.bun/new@2.0.0/package.json"),
			"{}\n"
		);
		expect(recorderFor(root).hasPassed(A_TEST)).toBe(true);
	});

	test("a package in use that moves to another installed version ends the pass", () => {
		const root = writeRepository(
			fixture({
				"package.json": '{"name":"root","dependencies":{"zag":"1"}}\n',
				"node_modules/.bun/zag@1.0.0/package.json": "{}\n",
				"node_modules/.bun/zag@2.0.0/package.json": "{}\n",
			})
		);
		mkdirSync(path.join(root, "node_modules"), { recursive: true });
		symlinkSync(".bun/zag@1.0.0", path.join(root, "node_modules/zag"));
		passOnce(recorderFor(root), A_TEST);
		rmSync(path.join(root, "node_modules/zag"));
		symlinkSync(".bun/zag@2.0.0", path.join(root, "node_modules/zag"));
		expect(recorderFor(root).hasPassed(A_TEST)).toBe(false);
	});

	test.each([
		["a root link", "node_modules/zag", ".bun/zag@1.0.0", ".bun/zag@2.0.0"],
		[
			"a scoped root link",
			"node_modules/@zag-js/toast",
			"../.bun/zag@1.0.0",
			"../.bun/zag@2.0.0",
		],
		[
			"a link in the package's node_modules",
			"pkg/node_modules/zag",
			"../../node_modules/.bun/zag@1.0.0",
			"../../node_modules/.bun/zag@2.0.0",
		],
		[
			"a transitive link inside another installed package",
			"node_modules/.bun/parent@1.0.0/node_modules/zag",
			"../../zag@1.0.0",
			"../../zag@2.0.0",
		],
		[
			"a transitive scoped link inside another installed package",
			"node_modules/.bun/parent@1.0.0/node_modules/@zag-js/toast",
			"../../../zag@1.0.0",
			"../../../zag@2.0.0",
		],
	])(
		"%s that moves to another installed version, same names, invalidates the pass",
		(_label, link, before, after) => {
			const root = writeRepository(
				fixture({
					"package.json": `${JSON.stringify({
						name: "root",
						dependencies: {
							zag: "1",
							"@zag-js/toast": "1",
							parent: "1",
						},
					})}\n`,
					"pkg/package.json":
						'{"name":"@t/pkg","dependencies":{"zag":"1"}}\n',
					"node_modules/.bun/zag@1.0.0/package.json": "{}\n",
					"node_modules/.bun/zag@2.0.0/package.json": "{}\n",
					"node_modules/.bun/parent@1.0.0/node_modules/.keep": "\n",
				})
			);
			symlinkSync(
				".bun/parent@1.0.0/node_modules/parent",
				path.join(root, "node_modules/parent")
			);
			mkdirSync(path.dirname(path.join(root, link)), { recursive: true });
			symlinkSync(before, path.join(root, link));
			passOnce(recorderFor(root), A_TEST);
			rmSync(path.join(root, link));
			symlinkSync(after, path.join(root, link));
			expect(recorderFor(root).hasPassed(A_TEST)).toBe(false);
		}
	);

	test("without node_modules/.bun nothing is recorded", () => {
		const root = writeRepository(
			fixture({ "node_modules/.bun/pkg@1.0.0/package.json": null })
		);
		passOnce(recorderFor(root), A_TEST);
		expect(recorderFor(root).hasPassed(A_TEST)).toBe(false);
	});
});

describe("a barrel that a test imports by name is an input: its exports, its targets and whether they exist", () => {
	const BARREL = "pkg/src/index.ts";
	const BUTTON = "pkg/src/Button.ts";
	const OTHER = "pkg/src/Other.ts";
	const SIDE = "pkg/src/Side.ts";
	const NAMED_TEST = "pkg/src/named.test.ts";
	const BUTTON_AND_OTHER =
		'export { Button } from "./Button.ts";\nexport { Other } from "./Other.ts";\n';

	/** The test imports Button by name from the barrel: the precise graph skips the barrel, the broad one keeps it. */
	function barrelOptions(): Partial<PassRecordOptions> {
		return {
			dependencies: new Map([
				[NAMED_TEST, new Set([BUTTON])],
				[BARREL, new Set([BUTTON])],
				[BUTTON, new Set()],
				[OTHER, new Set()],
				[SIDE, new Set()],
			]),
			globDependencies: new Map(),
			barrels: new Set([BARREL]),
			mockCandidates: new Map(),
			broadDependencies: new Map([
				[NAMED_TEST, new Set([BARREL])],
				[BARREL, new Set([BUTTON, OTHER, SIDE])],
			]),
		};
	}

	function barrelFixture(barrel: string): Record<string, string> {
		return fixture({
			// By package name, as the web tests import a workspace package: no relative literal reaches the barrel.
			[NAMED_TEST]:
				'import { Button } from "@test/ui";\nexport const t = Button;\n',
			[BARREL]: barrel,
			[BUTTON]: "export const Button = 1;\n",
			[OTHER]: "export const Other = 2;\n",
			[SIDE]: "export const side = 3;\n",
		});
	}

	test.each([
		[
			"a barrel that gains an export of a missing file",
			BUTTON_AND_OTHER,
			(root: string) => {
				writeFileSync(
					path.join(root, BARREL),
					`${BUTTON_AND_OTHER}export { Missing } from "./Missing.ts";\n`
				);
			},
		],
		[
			"a re-exported file that is deleted",
			BUTTON_AND_OTHER,
			(root: string) => {
				rmSync(path.join(root, OTHER));
			},
		],
		[
			"a re-exported file with no test of its own that throws at load",
			'export { Button } from "./Button.ts";\nexport { side } from "./Side.ts";\n',
			(root: string) => {
				writeFileSync(
					path.join(root, SIDE),
					'throw new Error("boom");\nexport const side = 3;\n'
				);
			},
		],
	])("%s invalidates the pass", (_label, barrel, edit) => {
		const root = writeRepository(barrelFixture(barrel));
		passOnce(recorderFor(root, barrelOptions()), NAMED_TEST);
		edit(root);
		expect(recorderFor(root, barrelOptions()).hasPassed(NAMED_TEST)).toBe(
			false
		);
	});
});

describe("a __mocks__ sibling is an input of a test that mocks its module", () => {
	const MOCKED_TEST =
		'vi.mock("./m.ts");\nimport { a } from "./a.ts";\nexport const t = a;\n';
	const MOCKED_MODULE = "pkg/src/m.ts";
	const SIBLING = "pkg/src/__mocks__/m.ts";

	test("with no sibling, the pass holds", () => {
		const root = writeRepository(
			fixture({
				[A_TEST]: MOCKED_TEST,
				[MOCKED_MODULE]: "export const m = 1;\n",
			})
		);
		const recorder = recorderOverGraph(root);
		passOnce(recorder, A_TEST);
		expect(recorder.hasPassed(A_TEST)).toBe(true);
	});

	test("an edited sibling ends the pass", () => {
		const root = writeRepository(
			fixture({
				[A_TEST]: MOCKED_TEST,
				[MOCKED_MODULE]: "export const m = 1;\n",
				[SIBLING]: "export const m = 2;\n",
			})
		);
		const recorder = recorderOverGraph(root);
		passOnce(recorder, A_TEST);
		writeFileSync(path.join(root, SIBLING), "export const m = 3;\n");
		expect(recorder.hasPassed(A_TEST)).toBe(false);
	});

	test("a sibling added after the record ends the pass", () => {
		const root = writeRepository(
			fixture({
				[A_TEST]: MOCKED_TEST,
				[MOCKED_MODULE]: "export const m = 1;\n",
			})
		);
		const recorder = recorderOverGraph(root);
		passOnce(recorder, A_TEST);
		mkdirSync(path.join(root, "pkg/src/__mocks__"), { recursive: true });
		writeFileSync(path.join(root, SIBLING), "export const m = 2;\n");
		expect(recorder.hasPassed(A_TEST)).toBe(false);
	});

	test("a sibling deleted after the record ends the pass", () => {
		const root = writeRepository(
			fixture({
				[A_TEST]: MOCKED_TEST,
				[MOCKED_MODULE]: "export const m = 1;\n",
				[SIBLING]: "export const m = 2;\n",
			})
		);
		const recorder = recorderOverGraph(root);
		passOnce(recorder, A_TEST);
		rmSync(path.join(root, SIBLING));
		expect(recorder.hasPassed(A_TEST)).toBe(false);
	});

	test("an index file in a root __mocks__ folder for a bare package ends the pass", () => {
		const root = writeRepository(
			fixture({
				[A_TEST]:
					'vi.mock("@t/lib");\nimport { a } from "./a.ts";\nexport const t = a;\n',
			})
		);
		const recorder = recorderOverGraph(root);
		passOnce(recorder, A_TEST);
		mkdirSync(path.join(root, "pkg/__mocks__/@t/lib"), { recursive: true });
		writeFileSync(
			path.join(root, "pkg/__mocks__/@t/lib/index.ts"),
			"export const p = 1;\n"
		);
		expect(recorder.hasPassed(A_TEST)).toBe(false);
	});

	test("a mock named by import() ends the pass when its sibling is edited", () => {
		const root = writeRepository(
			fixture({
				[A_TEST]:
					'vi.mock(import("./m.ts"));\nimport { m } from "./m.ts";\nexport const t = m;\n',
				[MOCKED_MODULE]: "export const m = 1;\n",
				[SIBLING]: "export const m = 2;\n",
			})
		);
		const recorder = recorderOverGraph(root);
		passOnce(recorder, A_TEST);
		writeFileSync(path.join(root, SIBLING), "export const m = 3;\n");
		expect(recorder.hasPassed(A_TEST)).toBe(false);
	});

	test("a root __mocks__ file for a bare package the test mocks ends the pass", () => {
		const root = writeRepository(
			fixture({
				[A_TEST]:
					'vi.mock("@t/pkg");\nimport { a } from "./a.ts";\nexport const t = a;\n',
			})
		);
		const recorder = recorderOverGraph(root);
		passOnce(recorder, A_TEST);
		mkdirSync(path.join(root, "pkg/__mocks__/@t"), { recursive: true });
		writeFileSync(
			path.join(root, "pkg/__mocks__/@t/pkg.ts"),
			"export const p = 1;\n"
		);
		expect(recorder.hasPassed(A_TEST)).toBe(false);
	});
});

describe("a file that the run loaded, and the static closure does not hold, is an input", () => {
	const EXTRA = "pkg/src/extra.ts";

	test("an edit to a loaded file the test does not import ends the pass", () => {
		const root = writeRepository(
			fixture({
				[A_TEST]: 'import { a } from "./a.ts";\nexport const t = a;\n',
				[EXTRA]: "export const x = 1;\n",
			})
		);
		const recorder = recorderOverGraph(root);
		passOnce(recorder, A_TEST, [EXTRA]);
		expect(recorderOverGraph(root).hasPassed(A_TEST)).toBe(true);
		writeFileSync(path.join(root, EXTRA), "export const x = 2;\n");
		expect(recorderOverGraph(root).hasPassed(A_TEST)).toBe(false);
	});

	test("a loaded file given as an absolute path, with a query, is an input too", () => {
		const root = writeRepository(
			fixture({
				[A_TEST]: 'import { a } from "./a.ts";\nexport const t = a;\n',
				[EXTRA]: "export const x = 1;\n",
			})
		);
		const recorder = recorderOverGraph(root);
		passOnce(recorder, A_TEST, [`file://${path.join(root, EXTRA)}?v=1`]);
		writeFileSync(path.join(root, EXTRA), "export const x = 2;\n");
		expect(recorderOverGraph(root).hasPassed(A_TEST)).toBe(false);
	});

	test("a loaded file written in the millisecond of the snapshot counts as older than the run", () => {
		const root = writeRepository(
			fixture({
				[A_TEST]: 'import { a } from "./a.ts";\nexport const t = a;\n',
				[EXTRA]: "export const x = 1;\n",
			})
		);
		const recorder = recorderOverGraph(root);
		const { ctimeMs } = statSync(path.join(root, EXTRA));
		const clock = spyOn(Date, "now").mockReturnValue(Math.floor(ctimeMs));
		recorder.snapshot([A_TEST]);
		clock.mockRestore();
		recorder.record([{ testFile: A_TEST, ranFiles: [EXTRA] }]);
		expect(recorder.hasPassed(A_TEST)).toBe(true);
	});

	test("a loaded file edited during the run means no record", () => {
		const root = writeRepository(
			fixture({
				[A_TEST]: 'import { a } from "./a.ts";\nexport const t = a;\n',
				[EXTRA]: "export const x = 1;\n",
			})
		);
		const recorder = recorderOverGraph(root);
		recorder.snapshot([A_TEST]);
		Bun.sleepSync(20);
		writeFileSync(path.join(root, EXTRA), "export const x = 2;\n");
		recorder.record([{ testFile: A_TEST, ranFiles: [EXTRA] }]);
		expect(recorder.hasPassed(A_TEST)).toBe(false);
	});

	test("an import of a loaded file edited during the run means no record", () => {
		const deep = "pkg/src/deep.ts";
		const root = writeRepository(
			fixture({
				[A_TEST]: 'import { a } from "./a.ts";\nexport const t = a;\n',
				[EXTRA]:
					'export { d } from "./deep.ts";\nexport const x = 1;\n',
				[deep]: "export const d = 1;\n",
			})
		);
		const recorder = recorderOverGraph(root);
		recorder.snapshot([A_TEST]);
		Bun.sleepSync(20);
		writeFileSync(path.join(root, deep), "export const d = 2;\n");
		recorder.record([{ testFile: A_TEST, ranFiles: [EXTRA] }]);
		expect(recorder.hasPassed(A_TEST)).toBe(false);
	});

	test("a loaded file that only an unlisted glob module imports is an input", () => {
		const onlyGlob = "pkg/src/onlyGlob.ts";
		const root = writeRepository(
			fixture({
				[A_TEST]:
					'export const m = import.meta.glob("./globbed/*.ts");\n',
				"pkg/src/globbed/one.ts":
					'import { o } from "../onlyGlob.ts";\nexport const one = o;\n',
				[onlyGlob]: "export const o = 1;\n",
			})
		);
		passOnce(recorderOverGraph(root), A_TEST, [onlyGlob]);
		expect(recorderOverGraph(root).hasPassed(A_TEST)).toBe(true);
		writeFileSync(path.join(root, onlyGlob), "export const o = 2;\n");
		expect(recorderOverGraph(root).hasPassed(A_TEST)).toBe(false);
	});

	test("a hoisted link that points to another version keeps the pass: two installs of one lockfile differ there", () => {
		const root = writeRepository(
			fixture({
				"package.json": '{"name":"root","dependencies":{"dep":"1"}}\n',
				"node_modules/.bun/dep@1.0.0/node_modules/dep/index.js": "1;\n",
				"node_modules/.bun/dep@2.0.0/node_modules/dep/index.js": "2;\n",
				"node_modules/.bun/node_modules/.keep": "\n",
			})
		);
		symlinkSync(
			".bun/dep@1.0.0/node_modules/dep",
			path.join(root, "node_modules/dep")
		);
		const link = path.join(root, "node_modules/.bun/node_modules/dep");
		symlinkSync("../dep@1.0.0/node_modules/dep", link);
		passOnce(recorderOverGraph(root), A_TEST);
		expect(recorderOverGraph(root).hasPassed(A_TEST)).toBe(true);
		rmSync(link);
		symlinkSync("../dep@2.0.0/node_modules/dep", link);
		expect(recorderOverGraph(root).hasPassed(A_TEST)).toBe(true);
	});

	test("a loaded file that is deleted ends the pass", () => {
		const root = writeRepository(
			fixture({
				[A_TEST]: 'import { a } from "./a.ts";\nexport const t = a;\n',
				[EXTRA]: "export const x = 1;\n",
			})
		);
		const recorder = recorderOverGraph(root);
		passOnce(recorder, A_TEST, [EXTRA]);
		rmSync(path.join(root, EXTRA));
		expect(recorderOverGraph(root).hasPassed(A_TEST)).toBe(false);
	});

	test("a loaded file under node_modules is not an input of the record", () => {
		const root = writeRepository(
			fixture({
				[A_TEST]: 'import { a } from "./a.ts";\nexport const t = a;\n',
				"pkg/node_modules/dep/index.js": "export const d = 1;\n",
			})
		);
		const recorder = recorderOverGraph(root);
		passOnce(recorder, A_TEST, ["pkg/node_modules/dep/index.js"]);
		expect(recorder.hasPassed(A_TEST)).toBe(true);
	});
});

describe("a file that carried no marker in the run", () => {
	test.each([
		[
			"is hashed whole: an edit in a body ends the pass",
			new Set<string>(),
			false,
		],
		[
			"seen for another test is held by its skeleton",
			new Set(["pkg/src/a.ts"]),
			true,
		],
	])("%s", (_label, seenFiles, keeps) => {
		const file = "pkg/src/a.ts";
		const root = writeRepository(
			fixture({ [file]: "export const a = () => 1;\n" })
		);
		const recorder = recorderFor(root);
		recorder.snapshot([A_TEST]);
		recorder.record([
			{ testFile: A_TEST, ranFiles: [], ranFunctions: [], seenFiles },
		]);
		expect(recorderFor(root).hasPassed(A_TEST)).toBe(true);
		writeFileSync(path.join(root, file), "export const a = () => 2;\n");
		expect(recorderFor(root).hasPassed(A_TEST)).toBe(keeps);
	});
});

describe("leftovers of a killed run", () => {
	test("old ones go, new ones and other files stay", () => {
		const directory = temporaryDirectory("jos-leftovers-");
		const old = new Date(Date.now() - 2 * DAY_MS);
		for (const name of ["own.1.tmp", "other.1.tmp", "own.json"]) {
			writeFileSync(path.join(directory, name), "x");
			utimesSync(path.join(directory, name), old, old);
		}
		writeFileSync(path.join(directory, "own.2.tmp"), "x");
		removeLeftovers(directory, "own.", Date.now());
		expect(readdirSync(directory).sort()).toEqual([
			"other.1.tmp",
			"own.2.tmp",
			"own.json",
		]);
	});
});

describe("the reads of the decision as the picture before the run", () => {
	const keep = { keepsReads: true };

	test("a pass without an edit is recorded", () => {
		const root = writeRepository(fixture());
		const recorder = recorderFor(root, keep);
		expect(recorder.hasPassed(A_TEST)).toBe(false);
		passOnce(recorder, A_TEST);
		expect(recorderFor(root).hasPassed(A_TEST)).toBe(true);
	});

	test.each([
		["between the decision and the run", true],
		["during the run", false],
	])("an edit %s leaves no record", (_label, isBeforeRun) => {
		const root = writeRepository(fixture());
		passOnce(recorderFor(root), A_TEST);
		function write(value: number): void {
			writeFileSync(
				path.join(root, "pkg/src/a.ts"),
				`export const a = ${value};\n`
			);
		}
		write(2);
		const recorder = recorderFor(root, keep);
		// The old entry makes the decision read the file.
		expect(recorder.hasPassed(A_TEST)).toBe(false);
		if (isBeforeRun) write(3);
		recorder.snapshot([A_TEST]);
		if (!isBeforeRun) write(3);
		recorder.record([{ testFile: A_TEST, ranFiles: [] }]);
		expect(recorderFor(root).hasPassed(A_TEST)).toBe(false);
	});
});

describe("a script test that imports a package is an input: its manifest", () => {
	test("a script test that imports a package holds the package's manifest: a change ends its pass", () => {
		const script = "scripts/t.test.ts";
		const root = writeRepository(
			fixture({
				[script]:
					'import { a } from "../pkg/src/a.ts";\nexport const t = a;\n',
			})
		);
		const recorder = recorderOverGraph(root);
		passOnce(recorder, script);
		writeFileSync(
			path.join(root, "pkg/package.json"),
			'{"name":"@t/pkg","version":"2.0.0"}\n'
		);
		expect(recorder.hasPassed(script)).toBe(false);
	});

	test("an installed package of the imported package that moves to another version ends its pass", () => {
		const script = "scripts/t.test.ts";
		const root = writeRepository(
			fixture({
				[script]:
					'import { a } from "../pkg/src/a.ts";\nexport const t = a;\n',
				"pkg/package.json":
					'{"name":"@t/pkg","dependencies":{"dep":"*"}}\n',
				"node_modules/.bun/dep@1.0.0/node_modules/dep/index.js": "1;\n",
				"node_modules/.bun/dep@2.0.0/node_modules/dep/index.js": "2;\n",
				"pkg/node_modules/.keep": "\n",
			})
		);
		const link = path.join(root, "pkg/node_modules/dep");
		const store = "../../node_modules/.bun";
		symlinkSync(`${store}/dep@1.0.0/node_modules/dep`, link);
		passOnce(recorderOverGraph(root), script);
		expect(recorderOverGraph(root).hasPassed(script)).toBe(true);
		rmSync(link);
		symlinkSync(`${store}/dep@2.0.0/node_modules/dep`, link);
		expect(recorderOverGraph(root).hasPassed(script)).toBe(false);
	});
});

describe("a stylesheet's url() asset is an input of the tests that reach the stylesheet", () => {
	test("a change to the asset ends the pass of a test that imports the stylesheet", () => {
		const root = writeRepository(
			fixture({
				[A_TEST]: 'import "./style.scss";\nexport const t = 1;\n',
				"pkg/src/style.scss": ".a { background: url(hero.png); }\n",
				"pkg/src/hero.png": "png v1\n",
				// Code imports the asset, so it is not a loose input of every pass.
				"pkg/src/icon.ts":
					'import hero from "./hero.png";\nexport const h = hero;\n',
			})
		);
		const recorder = recorderOverGraph(root);
		passOnce(recorder, A_TEST);
		writeFileSync(path.join(root, "pkg/src/hero.png"), "png v2\n");
		expect(recorder.hasPassed(A_TEST)).toBe(false);
	});
});

function plainPass(recorder: Recorder, testFile: string): void {
	recorder.snapshot([testFile]);
	recorder.record([{ testFile, ranFiles: undefined }]);
}

describe("a pass of a run that did not list its files", () => {
	test("holds every file that a glob of the test names", () => {
		const root = writeRepository(fixture());
		plainPass(recorderFor(root), B_TEST);
		expect(recorderFor(root).hasPassed(B_TEST)).toBe(true);
		writeFileSync(path.join(root, M2), "export const m2 = 9;\n");
		expect(recorderFor(root).hasPassed(B_TEST)).toBe(false);
	});

	test("is kept although a glob also names a test that reads files, until that test changes", () => {
		const reading = "pkg/convex/reading.test.ts";
		const text =
			'import { readFileSync } from "node:fs";\nexport const r = readFileSync;\n';
		const root = writeRepository(fixture({ [reading]: text }));
		plainPass(recorderOverGraph(root), B_TEST);
		expect(recorderOverGraph(root).hasPassed(B_TEST)).toBe(true);
		writeFileSync(path.join(root, reading), `${text}// edited\n`);
		expect(recorderOverGraph(root).hasPassed(B_TEST)).toBe(false);
	});

	test("does not push out the passes that list their files", () => {
		const root = writeRepository(fixture());
		passOnce(recorderFor(root), B_TEST, [M1]);
		for (let index = 0; index < 12; index += 1) {
			writeFileSync(path.join(root, M2), `export const m2 = ${index};\n`);
			plainPass(recorderFor(root), B_TEST);
		}
		writeFileSync(path.join(root, M2), "export const m2 = 99;\n");
		expect(recorderFor(root).hasPassed(B_TEST)).toBe(true);
	});
});

/** Replaces the first `from` of a file of the fixture with `to`. */
function replaced(root: string, file: string, from: string, to: string) {
	const text = readFileSync(path.join(root, file), "utf8");
	writeFileSync(path.join(root, file), text.replace(from, to));
}

describe("the body of a function that did not run is no input of a pass", () => {
	const LIB = "pkg/src/lib.ts";
	const HELPER = "pkg/src/helper.ts";
	const OTHER = "pkg/src/other.ts";
	const LIB_TEST = "pkg/src/lib.test.ts";
	const LIB_SOURCE = [
		'import { helper } from "./helper.ts";',
		"export const top = 1;",
		"export function used() { return helper() + 1; }",
		"export function unused() { return 2; }",
		"",
	].join("\n");
	const LIB_TEST_SOURCE = [
		'import { used, top } from "./lib.ts";',
		"export const t = used() + top;",
		"",
	].join("\n");

	function libraryFixture(
		librarySource = LIB_SOURCE,
		testSource = LIB_TEST_SOURCE
	) {
		return writeRepository({
			...fixture(),
			[LIB]: librarySource,
			[LIB_TEST]: testSource,
			[HELPER]: "export const helper = () => 1;\n",
			[OTHER]: "export const other = 3;\n",
		});
	}

	/** One pass with its list of loaded files and of the files of which a function ran. */
	function passWith(
		root: string,
		ranFunctions: string[] | undefined,
		testFile = LIB_TEST
	): void {
		const recorder = recorderOverGraph(root);
		recorder.snapshot([testFile]);
		recorder.record([{ testFile, ranFiles: [LIB], ranFunctions }]);
	}

	test("an edit inside a function that did not run keeps the pass", () => {
		const root = libraryFixture();
		passWith(root, []);
		expect(recorderOverGraph(root).hasPassed(LIB_TEST)).toBe(true);
		replaced(root, LIB, "return 2;", "return 22;");
		expect(recorderOverGraph(root).hasPassed(LIB_TEST)).toBe(true);
	});

	test("an edit inside a function that ran ends the pass", () => {
		const root = libraryFixture();
		passWith(root, [LIB]);
		replaced(root, LIB, "return helper() + 1;", "return helper() + 5;");
		expect(recorderOverGraph(root).hasPassed(LIB_TEST)).toBe(false);
	});

	test.each([
		{
			name: "an edit at the top level ends the pass, though no function ran",
			source: LIB_SOURCE,
			test: LIB_TEST_SOURCE,
			ranFunctions: [] as string[] | undefined,
			from: "export const top = 1;",
			to: "export const top = 7;",
		},
		{
			name: "a new import inside the body of a function that did not run ends the pass",
			source: LIB_SOURCE,
			test: LIB_TEST_SOURCE,
			ranFunctions: [] as string[] | undefined,
			from: "export function unused() { return 2; }",
			to: 'export function unused() { return import("./other.ts"); }',
		},
		{
			name: "a file the test reads as text (?raw) is hashed whole, though no function of it ran",
			source: LIB_SOURCE,
			test: [
				'import { used, top } from "./lib.ts";',
				'import text from "./lib.ts?raw";',
				"export const t = used() + top + text.length;",
				"",
			].join("\n"),
			ranFunctions: [] as string[] | undefined,
			from: "return 2;",
			to: "return 22;",
		},
		{
			name: "without a list of functions every file is hashed whole",
			source: LIB_SOURCE,
			test: LIB_TEST_SOURCE,
			ranFunctions: undefined,
			from: "return 2;",
			to: "return 22;",
		},
	])("$name", ({ source, test: testSource, ranFunctions, from, to }) => {
		const root = libraryFixture(source, testSource);
		passWith(root, ranFunctions);
		replaced(root, LIB, from, to);
		expect(recorderOverGraph(root).hasPassed(LIB_TEST)).toBe(false);
	});

	test("a comment inside a function that did not run keeps the pass", () => {
		const root = libraryFixture();
		passWith(root, []);
		replaced(root, LIB, "return 2;", "return 2; /* a note */");
		expect(recorderOverGraph(root).hasPassed(LIB_TEST)).toBe(true);
	});
});
