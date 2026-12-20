import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

import { installedFieldsOf } from "./installed.ts";
import { createFileReader } from "./passedFiles.ts";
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

/** The root declares zag, @zag-js/toast, parent and late; the package declares zag. */
function base(): Record<string, string> {
	return {
		"package.json": `${JSON.stringify({
			name: "root",
			dependencies: {
				zag: "1",
				"@zag-js/toast": "1",
				parent: "1",
				late: "1",
			},
		})}\n`,
		"pkg/package.json": `${JSON.stringify({
			name: "@t/pkg",
			dependencies: { zag: "1" },
		})}\n`,
		"node_modules/.bun/zag@1.0.0/node_modules/zag/index.js": "1;\n",
		"node_modules/.bun/zag@2.0.0/node_modules/zag/index.js": "2;\n",
		"node_modules/.bun/parent@1.0.0/node_modules/.keep": "\n",
	};
}

function link(root: string, linkPath: string, target: string): void {
	mkdirSync(path.dirname(path.join(root, linkPath)), { recursive: true });
	symlinkSync(target, path.join(root, linkPath));
}

function replaceLink(root: string, linkPath: string, target: string): void {
	rmSync(path.join(root, linkPath));
	link(root, linkPath, target);
}

function file(root: string, relativePath: string, content: string): void {
	mkdirSync(path.dirname(path.join(root, relativePath)), { recursive: true });
	writeFileSync(path.join(root, relativePath), content, "utf8");
}

/** A repository whose installed packages are linked as the base declares them. */
function linkedRepository(): string {
	const root = writeRepository(base(), "jos-installed-");
	link(root, "node_modules/zag", ".bun/zag@1.0.0/node_modules/zag");
	link(
		root,
		"pkg/node_modules/zag",
		"../../node_modules/.bun/zag@1.0.0/node_modules/zag"
	);
	link(root, "node_modules/parent", ".bun/parent@1.0.0/node_modules/parent");
	return root;
}

/** The fields of a repository, read by a new reader (nothing is cached across calls). */
function fieldsOf(
	root: string,
	closure: WorkspacePackage[] = [PACKAGE]
): string[] | undefined {
	return installedFieldsOf(
		createFileReader({
			repositoryRoot: root,
			dependencies: new Map(),
			globDependencies: new Map(),
			workspaces: [PACKAGE],
			barrels: new Set(),
			broadDependencies: new Map(),
			mockCandidates: new Map(),
		}),
		closure
	);
}

describe("installed packages hash only the packages in use", () => {
	test("an unused package folder, an unused root link and an unused hoisted link change nothing", () => {
		const root = linkedRepository();
		const before = fieldsOf(root);
		file(
			root,
			"node_modules/.bun/unused@1.0.0/node_modules/unused/index.js",
			"u;\n"
		);
		link(
			root,
			"node_modules/unused",
			".bun/unused@1.0.0/node_modules/unused"
		);
		link(
			root,
			"node_modules/.bun/node_modules/unused",
			"../unused@1.0.0/node_modules/unused"
		);
		expect(fieldsOf(root)).toEqual(before);
	});

	test("a declared link that is removed changes the fields", () => {
		const root = linkedRepository();
		const before = fieldsOf(root);
		rmSync(path.join(root, "node_modules/zag"));
		expect(fieldsOf(root)).not.toEqual(before);
	});

	test.each([
		[
			"a declared link",
			(root: string) => {
				replaceLink(
					root,
					"node_modules/zag",
					".bun/zag@2.0.0/node_modules/zag"
				);
			},
		],
		[
			"a transitive link",
			(root: string) => {
				replaceLink(
					root,
					"node_modules/.bun/parent@1.0.0/node_modules/zag",
					"../../zag@2.0.0"
				);
			},
		],
		[
			"a transitive scoped link",
			(root: string) => {
				replaceLink(
					root,
					"node_modules/.bun/parent@1.0.0/node_modules/@zag-js/toast",
					"../../../zag@2.0.0"
				);
			},
		],
	])(
		"%s that moves changes the fields",
		(_label, move: (root: string) => void) => {
			const root = linkedRepository();
			link(
				root,
				"node_modules/.bun/parent@1.0.0/node_modules/zag",
				"../../zag@1.0.0"
			);
			link(
				root,
				"node_modules/.bun/parent@1.0.0/node_modules/@zag-js/toast",
				"../../../zag@1.0.0"
			);
			link(
				root,
				"node_modules/.bun/node_modules/zag",
				"../zag@1.0.0/node_modules/zag"
			);
			const before = fieldsOf(root);
			move(root);
			expect(fieldsOf(root)).not.toEqual(before);
		}
	);

	test("a hoisted link that points to another version changes nothing: each install may choose another one", () => {
		const root = linkedRepository();
		const hoisted = "node_modules/.bun/node_modules/zag";
		link(root, hoisted, "../zag@1.0.0/node_modules/zag");
		const before = fieldsOf(root);
		replaceLink(root, hoisted, "../zag@2.0.0/node_modules/zag");
		expect(fieldsOf(root)).toEqual(before);
	});

	test("a declared package that is not installed changes the fields when it appears", () => {
		const root = linkedRepository();
		const before = fieldsOf(root);
		expect(before).toContain("node_modules/late");
		file(
			root,
			"node_modules/.bun/late@1.0.0/node_modules/late/index.js",
			"l;\n"
		);
		link(root, "node_modules/late", ".bun/late@1.0.0/node_modules/late");
		expect(fieldsOf(root)).not.toEqual(before);
	});

	test("a cycle between two installed packages ends", () => {
		const root = linkedRepository();
		link(
			root,
			"node_modules/.bun/parent@1.0.0/node_modules/zag",
			"../../zag@1.0.0"
		);
		link(
			root,
			"node_modules/.bun/zag@1.0.0/node_modules/parent",
			"../../parent@1.0.0"
		);
		const fields = fieldsOf(root);
		expect(fields).toBeDefined();
		expect(fields).toContain(
			"node_modules/.bun/zag@1.0.0/node_modules/parent"
		);
	});

	test("two repositories with the same content have equal fields", () => {
		const first = linkedRepository();
		const second = linkedRepository();
		expect(first).not.toBe(second);
		expect(fieldsOf(second)).toEqual(fieldsOf(first));
	});

	test("without node_modules/.bun there are no fields", () => {
		const root = writeRepository(
			{ "package.json": '{"name":"root"}\n' },
			"jos-installed-"
		);
		expect(fieldsOf(root)).toBeUndefined();
	});
});
