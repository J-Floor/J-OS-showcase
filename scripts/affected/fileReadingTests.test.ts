/**
 * A test that reads repository files or runs processes by itself has inputs that no
 * graph shows. Its record is never kept, so it is a candidate whenever any file of its
 * package changes.
 */
import { describe, expect, test } from "bun:test";

import { planAffectedTests } from "./plan.ts";
import { writeRepository } from "./testRepository.ts";
import type { WorkspacePackage } from "./workspaces.ts";

const PACKAGE: WorkspacePackage = {
	dir: "pkg",
	name: "@t/pkg",
	testScript: "vitest run",
	supportsFileArgs: true,
	exportsMap: new Map(),
	wildcardExports: [],
	workspaceDeps: new Set(),
};

function repositoryWith(extra: Record<string, string>): string {
	return writeRepository(
		{
			"package.json": '{"name":"root","workspaces":["pkg"]}\n',
			"turbo.json": "{}\n",
			"pkg/package.json": '{"name":"@t/pkg"}\n',
			"pkg/src/other.ts": "export const other = 1;\n",
			"pkg/src/plain.test.ts": "export const t = 1;\n",
			...extra,
		},
		"file-reading-"
	);
}

function packageTestsFor(root: string, changed: string): string[] {
	return planAffectedTests({
		repoRoot: root,
		changedFiles: [changed],
		deletedFiles: [],
		workspaces: [PACKAGE],
	}).packages.flatMap((item) => item.files);
}

describe("a test that reads files is a candidate when any file of its package changes", () => {
	test("a test that reads a file by itself runs when an unrelated file of its package changes", () => {
		const root = repositoryWith({
			"pkg/src/reads.test.ts":
				'import { readFileSync } from "node:fs";\nexport const t = readFileSync("pkg/src/other.ts", "utf8");\n',
		});
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["pkg/src/other.ts"],
			deletedFiles: [],
			workspaces: [PACKAGE],
		});
		const entry =
			plan.mode === "planned"
				? plan.packages.find((item) => item.pkgDir === "pkg")
				: undefined;
		expect(entry?.mode === "files" ? entry.files : []).toContain(
			"src/reads.test.ts"
		);
	});

	test("a test that reads a file through a helper runs when that file changes", () => {
		const root = repositoryWith({
			"pkg/src/readText.ts":
				'import { readFileSync } from "node:fs";\nexport const readText = (file: string) => readFileSync(file, "utf8");\n',
			"pkg/src/helped.test.ts":
				'import { readText } from "./readText.ts";\nexport const t = readText("pkg/src/other.ts");\n',
		});
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["pkg/src/other.ts"],
			deletedFiles: [],
			workspaces: [PACKAGE],
		});
		const entry =
			plan.mode === "planned"
				? plan.packages.find((item) => item.pkgDir === "pkg")
				: undefined;
		expect(entry?.mode === "files" ? entry.files : []).toContain(
			"src/helped.test.ts"
		);
	});

	test("a test that lists another tree runs when a file of that tree changes", () => {
		const root = repositoryWith({
			"libs/one/style.scss": "a {}\n",
			"other/one/style.scss": "a {}\n",
			"pkg/src/roots.ts": 'export const ROOTS = ["libs"];\n',
			"pkg/src/lists.test.ts":
				'import { execFileSync } from "node:child_process";\nimport { ROOTS } from "./roots.ts";\nexport const t = execFileSync("git", ["ls-files", ...ROOTS]);\n',
		});
		expect(packageTestsFor(root, "libs/one/style.scss")).toEqual([
			"src/lists.test.ts",
		]);
		expect(packageTestsFor(root, "other/one/style.scss")).toEqual([]);
	});

	test("a test whose helper lists one folder of its package runs for that folder only", () => {
		const root = repositoryWith({
			"pkg/server/a.ts": "export const a = 1;\n",
			"pkg/stubs/sources.ts":
				'import { readdirSync } from "node:fs";\nexport const sources = () => readdirSync(new URL("../server/", import.meta.url));\n',
			"pkg/stubs/any.ts":
				'import { readdirSync } from "node:fs";\nexport const any = (folder: string) => readdirSync(folder);\n',
			"pkg/src/one.test.ts":
				'import { sources } from "../stubs/sources.ts";\nexport const t = sources();\n',
			"pkg/src/unknown.test.ts":
				'import { any } from "../stubs/any.ts";\nexport const t = any(String(1));\n',
		});
		expect(packageTestsFor(root, "pkg/server/a.ts")).toEqual([
			"src/one.test.ts",
			"src/unknown.test.ts",
		]);
		expect(packageTestsFor(root, "pkg/src/other.ts")).toEqual([
			"src/unknown.test.ts",
		]);
	});

	test("a test that lists by a pattern runs for a file of another package that matches", () => {
		const root = repositoryWith({
			"libs/one/tool.json": "{}\n",
			"libs/one/a.ts": "export const a = 1;\n",
			"pkg/src/anchored.test.ts":
				'export const t = new Bun.Glob("{libs,apps}/*/tool*.json").scan(".");\n',
			"pkg/src/bare.test.ts":
				'export const t = Bun.spawn(["git", "ls-files", "--", "*tool.json", "*.ts"]);\n',
		});
		expect(packageTestsFor(root, "libs/one/tool.json")).toEqual([
			"src/anchored.test.ts",
			"src/bare.test.ts",
		]);
		expect(packageTestsFor(root, "libs/one/a.ts")).toEqual([]);
	});

	test("a lone wildcard in a listing helper is no file pattern", () => {
		const root = repositoryWith({
			"notes/plan.md": "# Plan\n",
			"pkg/stubs/sources.ts":
				'import { readdirSync } from "node:fs";\nexport const sources = () => readdirSync("server");\nexport const end = (text: string) => text.indexOf("*/");\n',
			"pkg/src/scan.test.ts":
				'import { sources } from "../stubs/sources.ts";\nexport const t = sources();\n',
		});
		expect(packageTestsFor(root, "notes/plan.md")).toEqual([]);
	});

	test("a folder that a listing test names to skip it does not narrow the listing", () => {
		const root = repositoryWith({
			"pkg/server/a.ts": "export const a = 1;\n",
			"pkg/src/scan.test.ts":
				'import { readdirSync } from "node:fs";\nexport const t = readdirSync("..").filter((name) => !name.includes("src"));\n',
		});
		expect(packageTestsFor(root, "pkg/server/a.ts")).toEqual([
			"src/scan.test.ts",
		]);
	});

	test("a tree that only an assertion names, next to a helper that lists others, is not read", () => {
		const root = repositoryWith({
			"libs/one/a.ts": "export const a = 1;\n",
			"libs/one/tool.json": "{}\n",
			"pkg/src/scope.ts":
				'import { readdirSync } from "node:fs";\nexport const scope = () => readdirSync("settings").concat("tool.json");\n',
			"pkg/src/scope.test.ts":
				'import { scope } from "./scope.ts";\nexport const t = scope().includes("libs/one");\n',
		});
		expect(packageTestsFor(root, "libs/one/a.ts")).toEqual([]);
		expect(packageTestsFor(root, "libs/one/tool.json")).toEqual([
			"src/scope.test.ts",
		]);
	});

	test("a test that reads no file is not a candidate for that change", () => {
		const root = repositoryWith({});
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["pkg/src/other.ts"],
			deletedFiles: [],
			workspaces: [PACKAGE],
		});
		const entry =
			plan.mode === "planned"
				? plan.packages.find((item) => item.pkgDir === "pkg")
				: undefined;
		expect(entry?.mode === "files" ? entry.files : []).not.toContain(
			"src/plain.test.ts"
		);
	});

	test("a test that reads a file the change does not name is not a candidate; one that lists a directory is", () => {
		const root = repositoryWith({
			"pkg/src/named.test.ts":
				'import { readFileSync } from "node:fs";\nexport const t = readFileSync("pkg/src/data.txt", "utf8");\n',
			"pkg/src/lists.test.ts":
				'import { readdirSync } from "node:fs";\nexport const t = readdirSync("pkg/src");\n',
		});
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["pkg/src/other.ts"],
			deletedFiles: [],
			workspaces: [PACKAGE],
		});
		const entry =
			plan.mode === "planned"
				? plan.packages.find((item) => item.pkgDir === "pkg")
				: undefined;
		const files = entry?.mode === "files" ? entry.files : [];
		expect(files).not.toContain("src/named.test.ts");
		expect(files).toContain("src/lists.test.ts");
	});
});

function scriptTestsFor(changed: string): string[] {
	const root = repositoryWith({
		"scripts/guard.test.ts":
			'import { readFileSync } from "node:fs";\nexport const t = readFileSync(".tool/settings.json", "utf8");\n',
		"scripts/flows.test.ts":
			'import { readdirSync } from "node:fs";\nimport { join } from "node:path";\nexport const t = readdirSync(join(".ci", "flows"));\n',
		"scripts/readTool.ts":
			'import { readFileSync } from "node:fs";\nexport const tool = () => readFileSync(".tool/other.json", "utf8");\n',
		"scripts/helped.test.ts":
			'import { tool } from "./readTool.ts";\nexport const t = tool();\n',
		".tool/other.json": "{}\n",
		".tool/settings.json": "{}\n",
		".ci/flows/new.yml": "on: push\n",
	});
	return planAffectedTests({
		repoRoot: root,
		changedFiles: [changed],
		deletedFiles: [],
		workspaces: [PACKAGE],
	}).scriptTests;
}
describe("a script test that reads files of the repository", () => {
	test("runs when the file that it names changes", () => {
		expect(scriptTestsFor(".tool/settings.json")).toEqual([
			"scripts/guard.test.ts",
		]);
	});

	test("runs when a file that its helper names changes", () => {
		expect(scriptTestsFor(".tool/other.json")).toEqual([
			"scripts/helped.test.ts",
		]);
	});

	test("runs when a file of the directory that it lists changes", () => {
		expect(scriptTestsFor(".ci/flows/new.yml")).toEqual([
			"scripts/flows.test.ts",
		]);
	});

	test("does not run for a file that it neither names nor lists", () => {
		expect(scriptTestsFor("pkg/src/other.ts")).toEqual([]);
	});
});
