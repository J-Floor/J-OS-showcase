import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
	chmodSync,
	mkdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import path from "node:path";

import { buildGraph } from "./graph.ts";
import { createPassRecord, type PassRecordOptions } from "./passed.ts";
import { repositoryStateOf } from "./repositoryState.ts";
import {
	temporaryDirectory,
	writeRepository as writeRepositoryAt,
} from "./testRepository.ts";
import type { WorkspacePackage } from "./workspaces.ts";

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
const A_SOURCE = "pkg/src/a.ts";
const UNRELATED = "pkg/src/unrelated.ts";

/** A checkout of a package whose test reads a file by itself: the node:fs import is in its helper. */
const BASE: Record<string, string> = {
	".gitignore": "node_modules/\n*.log\n",
	"package.json": '{"name":"root"}\n',
	"bun.lock": "lock v1\n",
	"turbo.json": "{}\n",
	"node_modules/.bun/pkg@1.0.0/package.json": "{}\n",
	"pkg/package.json": '{"name":"@t/pkg"}\n',
	"pkg/vitest.config.ts":
		'export default { test: { setupFiles: ["./test-stubs/setup.ts"] } };\n',
	"pkg/test-stubs/setup.ts": "export const setup = 1;\n",
	[A_SOURCE]:
		'import { readFileSync } from "node:fs";\nexport const a = readFileSync;\n',
	[A_TEST]: 'import { a } from "./a.ts";\nexport const t = a;\n',
	[UNRELATED]: "export const u = 1;\n",
	"pkg/src/unrelated.test.ts":
		'import { u } from "./unrelated.ts";\nexport const v = u;\n',
};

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

/** A committed checkout of `files`. */
function gitRepository(files: Record<string, string>): string {
	const root = writeRepositoryAt(files, "jos-readers-");
	expect(git(root, ["init", "-q"]).status).toBe(0);
	expect(git(root, ["add", "-A"]).status).toBe(0);
	expect(git(root, ["commit", "-q", "-m", "init"]).status).toBe(0);
	return root;
}

/** A recorder over the graph the runner builds. The store is outside the checkout. */
function recorderFor(
	root: string,
	store: string,
	environment: Record<string, string | undefined> = {}
) {
	const graph = buildGraph(root, [PACKAGE]);
	const options: PassRecordOptions = {
		repositoryRoot: root,
		dependencies: graph.dependencies,
		globDependencies: graph.globDependencies,
		workspaces: [PACKAGE],
		barrels: graph.barrels,
		broadDependencies: graph.broadDependencies,
		mockCandidates: graph.mockCandidates,
		directory: store,
		environment,
		runtime: RUNTIME,
		now: () => NOON,
	};
	return createPassRecord(options);
}

/** One pass of one test: snapshot before, record after, as the runner does. */
function passOnce(
	recorder: ReturnType<typeof recorderFor>,
	testFile: string
): void {
	recorder.snapshot([testFile]);
	recorder.record([{ testFile, ranFiles: [] }]);
}

function recordedCheckout(overrides: Record<string, string | null> = {}) {
	const files = Object.fromEntries(
		Object.entries({ ...BASE, ...overrides }).filter(
			([, content]) => content !== null
		)
	) as Record<string, string>;
	const root = gitRepository(files);
	const store = temporaryDirectory("jos-readers-store-");
	passOnce(recorderFor(root, store), A_TEST);
	return { root, store };
}

describe("a test that reads files by itself gets a repository record", () => {
	const rows: [string, Record<string, string>][] = [
		[
			"a node:fs import in a helper",
			{
				[A_SOURCE]:
					'import { readFileSync } from "node:fs";\nexport const x = readFileSync("y");\n',
			},
		],
		[
			"Bun.file in the test",
			{
				[A_TEST]:
					'import { a } from "./a.ts";\nexport const t = await Bun.file("y").text();\n',
			},
		],
		["process.cwd", { [A_SOURCE]: "export const c = process.cwd();\n" }],
		[
			"a child process",
			{
				[A_TEST]:
					'import { spawnSync } from "node:child_process";\nexport const t = spawnSync("ls");\n',
			},
		],
		[
			"a file import from bun",
			{
				[A_SOURCE]:
					'import { file } from "bun";\nexport const f = file("y");\n',
			},
		],
		[
			"a default import of process",
			{
				[A_SOURCE]:
					'import proc from "node:process";\nexport const c = proc.cwd();\n',
			},
		],
		[
			"a node:fs import in the package setup file",
			{
				"pkg/test-stubs/setup.ts":
					'import { readdirSync } from "node:fs";\nexport const s = readdirSync(".");\n',
			},
		],
		[
			"node:sqlite",
			{
				[A_SOURCE]:
					'import { DatabaseSync } from "node:sqlite";\nexport const d = DatabaseSync;\n',
			},
		],
		[
			"compile imported by name from sass",
			{
				[A_SOURCE]:
					'import { compile } from "sass";\nexport const c = compile("x.scss");\n',
			},
		],
		[
			"a require function made by createRequire",
			{
				[A_SOURCE]:
					'import { createRequire } from "node:module";\nexport const r = createRequire(import.meta.url)("fs");\n',
			},
		],
		[
			"sass.compile of a file",
			{
				[A_SOURCE]:
					'import * as sass from "sass";\nexport const c = sass.compile("x.scss");\n',
			},
		],
	];
	for (const [name, overrides] of rows) {
		test(name, () => {
			const { root, store } = recordedCheckout(overrides);
			expect(recorderFor(root, store).hasPassed(A_TEST)).toBe(true);
		});
	}
});

describe("a repository record holds while the checkout does not change", () => {
	test("it holds on the same tree", () => {
		const { root, store } = recordedCheckout();
		expect(recorderFor(root, store).hasPassed(A_TEST)).toBe(true);
	});

	test("an edit to a tracked file the test does not import ends it", () => {
		const { root, store } = recordedCheckout();
		writeFileSync(path.join(root, UNRELATED), "export const u = 2;\n");
		expect(recorderFor(root, store).hasPassed(A_TEST)).toBe(false);
	});

	test("a new untracked file ends it", () => {
		const { root, store } = recordedCheckout();
		writeFileSync(
			path.join(root, "pkg/src/new.ts"),
			"export const n = 1;\n"
		);
		expect(recorderFor(root, store).hasPassed(A_TEST)).toBe(false);
	});

	test("a deleted file ends it", () => {
		const { root, store } = recordedCheckout();
		rmSync(path.join(root, UNRELATED));
		expect(recorderFor(root, store).hasPassed(A_TEST)).toBe(false);
	});

	test("a change of the mode of a tracked file ends it", () => {
		const { root, store } = recordedCheckout();
		chmodSync(path.join(root, UNRELATED), 0o755);
		expect(recorderFor(root, store).hasPassed(A_TEST)).toBe(false);
	});

	test("an ignored file does not end it", () => {
		const { root, store } = recordedCheckout();
		writeFileSync(path.join(root, "debug.log"), "noise\n");
		expect(recorderFor(root, store).hasPassed(A_TEST)).toBe(true);
	});

	test("a changed JOS_ variable ends it, and its value is what counts", () => {
		const root = gitRepository(BASE);
		const store = temporaryDirectory("jos-readers-store-");
		const first = recorderFor(root, store, { JOS_X: "1" });
		passOnce(first, A_TEST);
		expect(recorderFor(root, store, { JOS_X: "1" }).hasPassed(A_TEST)).toBe(
			true
		);
		expect(recorderFor(root, store, { JOS_X: "2" }).hasPassed(A_TEST)).toBe(
			false
		);
	});

	test("a package in use that moves to another installed version ends it", () => {
		const { root, store } = recordedCheckout({
			"package.json": '{"name":"root","dependencies":{"zag":"1"}}\n',
			"node_modules/.bun/zag@1.0.0/package.json": "{}\n",
			"node_modules/.bun/zag@2.0.0/package.json": "{}\n",
		});
		mkdirSync(path.join(root, "node_modules"), { recursive: true });
		symlinkSync(".bun/zag@1.0.0", path.join(root, "node_modules/zag"));
		passOnce(recorderFor(root, store), A_TEST);
		expect(recorderFor(root, store).hasPassed(A_TEST)).toBe(true);
		rmSync(path.join(root, "node_modules/zag"));
		symlinkSync(".bun/zag@2.0.0", path.join(root, "node_modules/zag"));
		expect(recorderFor(root, store).hasPassed(A_TEST)).toBe(false);
	});

	test("an edit put back during the run leaves no record", async () => {
		const root = gitRepository(BASE);
		const store = temporaryDirectory("jos-readers-store-");
		const original = readFileSync(path.join(root, UNRELATED), "utf8");
		const recorder = recorderFor(root, store);
		recorder.snapshot([A_TEST]);
		await Bun.sleep(5);
		writeFileSync(path.join(root, UNRELATED), "export const u = 3;\n");
		writeFileSync(path.join(root, UNRELATED), original);
		recorder.record([{ testFile: A_TEST, ranFiles: [] }]);
		expect(recorderFor(root, store).hasPassed(A_TEST)).toBe(false);
	});

	test("an edit during the run that is not put back leaves no record", async () => {
		const root = gitRepository(BASE);
		const store = temporaryDirectory("jos-readers-store-");
		const recorder = recorderFor(root, store);
		recorder.snapshot([A_TEST]);
		await Bun.sleep(5);
		writeFileSync(path.join(root, UNRELATED), "export const u = 4;\n");
		recorder.record([{ testFile: A_TEST, ranFiles: [] }]);
		expect(recorderFor(root, store).hasPassed(A_TEST)).toBe(false);
	});
});

describe("the same content in two checkouts vouches for both", () => {
	test("a git worktree of the checkout sees the record", () => {
		const main = gitRepository(BASE);
		const worktree = path.join(temporaryDirectory("jos-readers-wt-"), "wt");
		expect(git(main, ["worktree", "add", "-q", worktree]).status).toBe(0);
		// The ignored package store is not in a worktree: the same installed packages are put there.
		mkdirSync(path.join(worktree, "node_modules/.bun/pkg@1.0.0"), {
			recursive: true,
		});
		writeFileSync(
			path.join(worktree, "node_modules/.bun/pkg@1.0.0/package.json"),
			"{}\n"
		);
		const store = temporaryDirectory("jos-readers-store-");
		passOnce(recorderFor(main, store), A_TEST);
		expect(repositoryStateOf(worktree)?.digest).toBe(
			repositoryStateOf(main)?.digest
		);
		expect(recorderFor(worktree, store).hasPassed(A_TEST)).toBe(true);
	});
});

describe("any other obstacle still means no record", () => {
	const obstacles: [string, Record<string, string>][] = [
		[
			"the whole environment is read",
			{
				[A_SOURCE]:
					'import { readFileSync } from "node:fs";\nexport const e = [readFileSync, Object.keys(process.env)];\n',
			},
		],
		[
			"a real fetch with no stub",
			{
				[A_SOURCE]:
					'import { readFileSync } from "node:fs";\nexport const f = () => fetch("https://example.com/x");\n',
			},
		],
		[
			"a socket with no stub",
			{
				[A_SOURCE]:
					'import { readFileSync } from "node:fs";\nexport const s = new WebSocket("wss://example.com");\n',
			},
		],
		[
			"a network module",
			{
				[A_SOURCE]:
					'import { readFileSync } from "node:fs";\nimport { request } from "node:http";\nexport const r = [readFileSync, request];\n',
			},
		],
		[
			"the environment imported from bun",
			{
				[A_SOURCE]:
					'import { readFileSync } from "node:fs";\nimport { env } from "bun";\nexport const e = [readFileSync, env];\n',
			},
		],
		[
			"a namespace import of bun, which can serve",
			{
				[A_SOURCE]:
					'import { readFileSync } from "node:fs";\nimport * as bun from "bun";\nexport const s = [readFileSync, bun];\n',
			},
		],
		[
			"Bun.serve",
			{
				[A_SOURCE]:
					'import { readFileSync } from "node:fs";\nexport const s = [readFileSync, Bun.serve];\n',
			},
		],
		[
			"a file that cannot be parsed",
			{
				[A_SOURCE]:
					'import { readFileSync } from "node:fs";\nexport const p = process; export const = ;\n',
			},
		],
		[
			"a ?raw import that names no file",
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
	];
	for (const [name, overrides] of obstacles) {
		test(name, () => {
			const { root, store } = recordedCheckout(overrides);
			expect(recorderFor(root, store).hasPassed(A_TEST)).toBe(false);
		});
	}

	test("a merge conflict in the checkout leaves no record", () => {
		const root = gitRepository(BASE);
		const store = temporaryDirectory("jos-readers-store-");
		expect(git(root, ["checkout", "-q", "-b", "side"]).status).toBe(0);
		writeFileSync(path.join(root, UNRELATED), "export const u = 5;\n");
		expect(git(root, ["commit", "-q", "-am", "side"]).status).toBe(0);
		expect(git(root, ["checkout", "-q", "-"]).status).toBe(0);
		writeFileSync(path.join(root, UNRELATED), "export const u = 6;\n");
		expect(git(root, ["commit", "-q", "-am", "main"]).status).toBe(0);
		expect(git(root, ["merge", "-q", "side"]).status).not.toBe(0);
		passOnce(recorderFor(root, store), A_TEST);
		expect(recorderFor(root, store).hasPassed(A_TEST)).toBe(false);
	});

	test("a directory that is not a git repository leaves no record", () => {
		const root = writeRepositoryAt(BASE, "jos-readers-nogit-");
		const store = temporaryDirectory("jos-readers-store-");
		passOnce(recorderFor(root, store), A_TEST);
		expect(recorderFor(root, store).hasPassed(A_TEST)).toBe(false);
	});
});
