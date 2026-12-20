import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { TYPED_LINT_LIMIT, typedLintFilesOf } from "./typeReach.ts";
import { discoverWorkspaces } from "./workspaces.ts";

const temporaryDirectories: string[] = [];

afterEach(() => {
	while (temporaryDirectories.length > 0) {
		const directory = temporaryDirectories.pop();
		if (directory !== undefined) {
			rmSync(directory, { recursive: true, force: true });
		}
	}
});

const WEB_CONFIG = `export const lintScope = {
	files: ["src/**/*.{ts,tsx}"],
	ignores: ["src/generated/**"],
};
`;

/** A git repository with two workspaces: apps/web and packages/ui. */
function fixture(files: Record<string, string>): string {
	const root = mkdtempSync(path.join(tmpdir(), "jos-typereach-"));
	temporaryDirectories.push(root);
	const all: Record<string, string> = {
		"apps/web/package.json": JSON.stringify({ name: "@test/web" }),
		"apps/web/lint-typed.config.ts": WEB_CONFIG,
		"packages/ui/package.json": JSON.stringify({
			name: "@test/ui",
			exports: { ".": "./src/index.ts" },
		}),
		"packages/ui/lint-typed.config.ts": `export const lintScope = { files: ["src/**/*.ts"] };\n`,
		...files,
	};
	for (const [relativePath, content] of Object.entries(all)) {
		const full = path.join(root, relativePath);
		mkdirSync(path.dirname(full), { recursive: true });
		writeFileSync(full, content, "utf8");
	}
	Bun.spawnSync(["git", "init", "-q"], { cwd: root });
	return root;
}

function reach(
	root: string,
	changedFiles: string[],
	deletedFiles: string[] = []
): Promise<string[] | undefined> {
	return typedLintFilesOf({
		repositoryRoot: root,
		changedFiles,
		deletedFiles,
		workspaces: discoverWorkspaces(root),
	});
}

const BASE = {
	"apps/web/src/a.ts": "export const a = 1;\n",
	"apps/web/src/unrelated.ts": "export const u = 2;\n",
};

describe("importers of a changed file", () => {
	test("a direct importer is listed with the change", async () => {
		const root = fixture({
			...BASE,
			"apps/web/src/b.ts": `import { a } from "./a";\nexport const b = a;\n`,
		});
		expect(await reach(root, ["apps/web/src/a.ts"])).toEqual([
			"apps/web/src/a.ts",
			"apps/web/src/b.ts",
		]);
	});

	test("a transitive importer is listed", async () => {
		const root = fixture({
			...BASE,
			"apps/web/src/b.ts": `import { a } from "./a";\nexport const b = a;\n`,
			"apps/web/src/c.ts": `import { b } from "./b";\nexport const c = b;\n`,
		});
		expect(await reach(root, ["apps/web/src/a.ts"])).toEqual([
			"apps/web/src/a.ts",
			"apps/web/src/b.ts",
			"apps/web/src/c.ts",
		]);
	});

	test("an import type counts", async () => {
		const root = fixture({
			...BASE,
			"apps/web/src/b.ts": `import type { A } from "./a";\nexport type B = A;\n`,
		});
		expect(await reach(root, ["apps/web/src/a.ts"])).toContain(
			"apps/web/src/b.ts"
		);
	});

	test("a type read through import(...) counts", async () => {
		const root = fixture({
			...BASE,
			"apps/web/src/b.ts": `export type B = import("./a").A;\n`,
		});
		expect(await reach(root, ["apps/web/src/a.ts"])).toContain(
			"apps/web/src/b.ts"
		);
	});

	test("an import with a comment before its path counts", async () => {
		const root = fixture({
			...BASE,
			"apps/web/src/b.ts": `import { a } from /* why */ "./a.ts";\nexport const b = a;\n`,
		});
		expect(await reach(root, ["apps/web/src/a.ts"])).toEqual([
			"apps/web/src/a.ts",
			"apps/web/src/b.ts",
		]);
	});

	test("a re-export counts", async () => {
		const root = fixture({
			...BASE,
			"apps/web/src/index.ts": `export { a } from "./a";\n`,
		});
		expect(await reach(root, ["apps/web/src/a.ts"])).toContain(
			"apps/web/src/index.ts"
		);
	});

	test("an import through a workspace package name counts", async () => {
		const root = fixture({
			"packages/ui/src/index.ts": "export const ui = 1;\n",
			"apps/web/src/x.ts": `import { ui } from "@test/ui";\nexport const x = ui;\n`,
		});
		expect(await reach(root, ["packages/ui/src/index.ts"])).toEqual([
			"apps/web/src/x.ts",
			"packages/ui/src/index.ts",
		]);
	});

	test("a .js specifier that names a .ts file counts", async () => {
		const root = fixture({
			...BASE,
			"apps/web/src/js.ts": `import { a } from "./a.js";\nexport const j = a;\n`,
		});
		expect(await reach(root, ["apps/web/src/a.ts"])).toContain(
			"apps/web/src/js.ts"
		);
	});

	test("an index file counts for a directory import", async () => {
		const root = fixture({
			"apps/web/src/lib/index.ts": "export const l = 1;\n",
			"apps/web/src/use.ts": `import { l } from "./lib";\nexport const u = l;\n`,
		});
		expect(await reach(root, ["apps/web/src/lib/index.ts"])).toContain(
			"apps/web/src/use.ts"
		);
	});

	test("a file named by import.meta.glob counts as an importer of its matches", async () => {
		const root = fixture({
			"apps/web/src/items/one.ts": "export const one = 1;\n",
			"apps/web/src/registry.ts": `export const all = import.meta.glob("./items/*.ts");\n`,
		});
		expect(await reach(root, ["apps/web/src/items/one.ts"])).toContain(
			"apps/web/src/registry.ts"
		);
	});

	test("a file the config ignores is not listed, but the files that reach it are", async () => {
		const root = fixture({
			...BASE,
			"apps/web/src/generated/api.ts": `import { a } from "../a";\nexport const api = a;\n`,
			"apps/web/src/page.tsx": `import { api } from "./generated/api";\nexport const page = api;\n`,
		});
		const files = await reach(root, ["apps/web/src/a.ts"]);
		expect(files).toEqual(["apps/web/src/a.ts", "apps/web/src/page.tsx"]);
	});

	test("a typed import.meta.glob counts too", async () => {
		const root = fixture({
			...BASE,
			"apps/web/src/items/one.ts": "export const one = 1;\n",
			"apps/web/src/registry.ts": `export const all = import.meta.glob<
	Record<string, unknown>
>(["./items/*.ts"], { eager: true });\n`,
		});
		expect(await reach(root, ["apps/web/src/items/one.ts"])).toEqual([
			"apps/web/src/items/one.ts",
			"apps/web/src/registry.ts",
		]);
	});

	test("an import through a wildcard export counts for the file it names only", async () => {
		const root = fixture({
			...BASE,
			"packages/ui/package.json": JSON.stringify({
				name: "@test/ui",
				exports: { "./parts/*": "./src/parts/*" },
			}),
			"packages/ui/src/parts/one.ts": "export const one = 1;\n",
			"packages/ui/src/parts/two.ts": "export const two = 2;\n",
			"apps/web/src/one.ts": `import { one } from "@test/ui/parts/one.ts";\nexport const x = one;\n`,
			"apps/web/src/two.ts": `import { two } from "@test/ui/parts/two.ts";\nexport const y = two;\n`,
		});
		expect(await reach(root, ["packages/ui/src/parts/one.ts"])).toEqual([
			"apps/web/src/one.ts",
			"packages/ui/src/parts/one.ts",
		]);
	});

	test("a declaration file and a Vite config are not listed: the tool refuses them", async () => {
		const root = fixture({
			...BASE,
			"apps/web/src/types.d.ts": `export type A = typeof import("./a.ts").a;\n`,
			"apps/web/src/vite.config.ts": `import { a } from "./a.ts";\nexport default a;\n`,
			"apps/web/src/user.ts": `import type { A } from "./types.d.ts";\nexport const x: A = 1;\n`,
		});
		expect(await reach(root, ["apps/web/src/a.ts"])).toEqual([
			"apps/web/src/a.ts",
			"apps/web/src/user.ts",
		]);
	});

	test("an unrelated file is not listed", async () => {
		const root = fixture({
			...BASE,
			"apps/web/src/b.ts": `import { a } from "./a";\nexport const b = a;\n`,
		});
		expect(await reach(root, ["apps/web/src/a.ts"])).not.toContain(
			"apps/web/src/unrelated.ts"
		);
	});

	test("a change of only styles or markdown gives an empty list", async () => {
		const root = fixture({ "apps/web/src/app.scss": "a {}\n" });
		expect(
			await reach(root, ["apps/web/src/app.scss", "apps/web/README.md"])
		).toEqual([]);
	});
});

describe("when the change cannot be narrowed", () => {
	const cases: [string, Record<string, string>, string[], string[]][] = [
		["a deleted code file", { ...BASE }, [], ["apps/web/src/gone.ts"]],
		[
			"a changed json file",
			{ "apps/web/src/data.json": "{}\n" },
			["apps/web/src/data.json"],
			[],
		],
		[
			"a changed declaration file",
			{ "apps/web/src/types.d.ts": "export type T = 1;\n" },
			["apps/web/src/types.d.ts"],
			[],
		],
		[
			"a changed file with declare global",
			{
				"apps/web/src/g.ts": `import type { X } from "./a";\ndeclare global { interface Window { x: X } }\n`,
			},
			["apps/web/src/g.ts"],
			[],
		],
		[
			"a changed global script with no import or export",
			{ "apps/web/src/script.ts": "const value = 1;\n" },
			["apps/web/src/script.ts"],
			[],
		],
		[
			"a changed lint-typed config",
			{},
			["apps/web/lint-typed.config.ts"],
			[],
		],
		[
			"a changed tsconfig",
			{ "apps/web/tsconfig.json": "{}\n" },
			["apps/web/tsconfig.json"],
			[],
		],
		[
			"a changed root file",
			{ "tsconfig.base.json": "{}\n" },
			["tsconfig.base.json"],
			[],
		],
		[
			"a changed file of an input of turbo's lint:typed task",
			{ "packages/result/src/index.ts": "export const r = 1;\n" },
			["packages/result/src/index.ts"],
			[],
		],
		[
			"a changed file that a lint-typed config imports",
			{
				"apps/web/lint-helper.ts": "export const helper = 1;\n",
				"apps/web/lint-typed.config.ts": `import { helper } from "./lint-helper.ts";\nexport const lintScope = { files: ["src/**/*.ts"], helper };\n`,
			},
			["apps/web/lint-helper.ts"],
			[],
		],
	];
	for (const [name, extra, changed, deleted] of cases) {
		test(`${name} lints everything`, async () => {
			const root = fixture({ ...BASE, ...extra });
			expect(await reach(root, changed, deleted)).toBeUndefined();
		});
	}

	test("a relative import of a deleted file lints everything", async () => {
		const root = fixture({
			...BASE,
			"apps/web/src/b.ts": `import { gone } from "./gone";\nexport const b = gone;\n`,
		});
		expect(
			await reach(root, ["apps/web/src/a.ts"], ["apps/web/src/gone.ts"])
		).toBeUndefined();
	});

	test("more files than the limit lints everything", async () => {
		const files: Record<string, string> = { ...BASE };
		for (let index = 0; index < TYPED_LINT_LIMIT; index++) {
			files[`apps/web/src/user${index}.ts`] =
				`import { a } from "./a";\nexport const u${index} = a;\n`;
		}
		const root = fixture(files);
		expect(await reach(root, ["apps/web/src/a.ts"])).toBeUndefined();
	});

	test.each([
		[
			"g.ts",
			`import type { A } from "./a.ts";\ndeclare global {\n\tfunction boom(): A;\n}\n`,
		],
		[
			"g.d.ts",
			`import type { A } from "./a.ts";\ndeclare module "x" {\n\texport const a: A;\n}\n`,
		],
	])(
		"a change behind a global type in %s lints everything",
		async (name, text) => {
			const root = fixture({
				...BASE,
				[`apps/web/src/${name}`]: text,
				"apps/web/src/user.ts": "export const x = boom();\n",
			});
			expect(await reach(root, ["apps/web/src/a.ts"])).toBeUndefined();
		}
	);

	test.each([['import(/* @vite-ignore */ "./a.ts")'], ["import(`./a.ts`)"]])(
		"%s counts as an import",
		async (call) => {
			const root = fixture({
				...BASE,
				"apps/web/src/lazy.ts": `export const lazy = () => ${call};\n`,
			});
			expect(await reach(root, ["apps/web/src/a.ts"])).toEqual([
				"apps/web/src/a.ts",
				"apps/web/src/lazy.ts",
			]);
		}
	);

	test.each([
		[".", "apps/web/src/deep/two.ts"],
		["..", "apps/web/src/deep/er/two.ts"],
	])(
		'an import from "%s" counts for the index file',
		async (specifier, importer) => {
			const root = fixture({
				...BASE,
				"apps/web/src/deep/index.ts": "export const one = 1;\n",
				[importer]: `import { one } from "${specifier}";\nexport const two = one;\n`,
			});
			expect(await reach(root, ["apps/web/src/deep/index.ts"])).toEqual(
				[importer, "apps/web/src/deep/index.ts"].sort()
			);
		}
	);

	test.each([
		[
			"removes a global declaration",
			"export {};\ndeclare global {\n\tconst boom: number;\n}\n",
		],
		["turns a global script into a module", "const boom = 1;\n"],
	])("an edit that %s lints everything", async (_label, before) => {
		const root = fixture({ ...BASE, "apps/web/src/g.ts": before });
		function git(...args: string[]): void {
			Bun.spawnSync(
				[
					"git",
					"-c",
					"user.name=t",
					"-c",
					"user.email=t@example.com",
					"-c",
					"commit.gpgsign=false",
					...args,
				],
				{ cwd: root }
			);
		}
		git("add", "-A");
		git("commit", "-q", "-m", "base");
		writeFileSync(
			path.join(root, "apps/web/src/g.ts"),
			"export const g = 1;\n"
		);
		const options = {
			repositoryRoot: root,
			deletedFiles: [],
			workspaces: discoverWorkspaces(root),
			baseReference: "HEAD",
		};
		expect(
			await typedLintFilesOf({
				...options,
				changedFiles: ["apps/web/src/g.ts"],
			})
		).toBeUndefined();
		// Another file of the same commit is narrowed as before.
		expect(
			await typedLintFilesOf({
				...options,
				changedFiles: ["apps/web/src/a.ts"],
			})
		).toEqual(["apps/web/src/a.ts"]);
	});

	test("a change to a file that is not in the repository lints everything", async () => {
		const root = fixture({ ...BASE });
		expect(
			await reach(root, ["apps/web/src/never-added.ts"])
		).toBeUndefined();
	});
});
