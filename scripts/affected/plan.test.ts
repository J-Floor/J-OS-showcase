import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { planAffectedTests } from "./plan.ts";

const temporaryDirectories: string[] = [];

function createFixtureRepository(files: Record<string, string>): string {
	const root = mkdtempSync(path.join(tmpdir(), "jos-affected-tests-"));
	temporaryDirectories.push(root);
	for (const [relativePath, content] of Object.entries(files)) {
		const full = path.join(root, relativePath);
		mkdirSync(path.dirname(full), { recursive: true });
		writeFileSync(full, content, "utf8");
	}
	return root;
}

afterEach(() => {
	while (temporaryDirectories.length > 0) {
		const directory = temporaryDirectories.pop();
		if (directory !== undefined) {
			rmSync(directory, { recursive: true, force: true });
		}
	}
});

function baseFixture(): Record<string, string> {
	return {
		"packages/ui/package.json": JSON.stringify({
			name: "@test/ui",
			exports: { ".": "./src/index.ts" },
			scripts: { test: "vitest run" },
		}),
		"packages/ui/src/tokens.scss": "$color: red;\n",
		"packages/ui/src/Button.scss":
			'@use "./tokens";\n.btn { color: tokens.$color; }\n',
		"packages/ui/src/Button.tsx":
			'import "./Button.scss";\nexport const Button = () => null;\n',
		"packages/ui/src/Button.test.tsx":
			'import { Button } from "./Button";\nexport { Button };\n',
		"packages/ui/src/Other.tsx": "export const Other = () => null;\n",
		"packages/ui/src/Other.test.tsx":
			'import { Other } from "./Other";\nexport { Other };\n',
		"packages/ui/src/index.ts":
			'export { Button } from "./Button";\nexport { Other } from "./Other";\n',
		"apps/web/package.json": JSON.stringify({
			name: "@test/web",
			dependencies: { "@test/ui": "workspace:*" },
			scripts: { test: "turbo-test" },
		}),
		"apps/web/src/leaf.ts": "export const value = 1;\n",
		"apps/web/src/mid.ts":
			'import { value } from "./leaf";\nexport const doubled = value * 2;\n',
		"apps/web/src/top.test.ts":
			'import { doubled } from "./mid";\nexport { doubled };\n',
		"apps/web/src/mocked.test.ts": 'vi.mock("./leaf");\n',
		"apps/web/src/page.tsx":
			'import { Button } from "@test/ui";\nexport { Button };\n',
		"apps/web/src/page.test.tsx":
			'import { Button } from "./page";\nexport { Button };\n',
		"apps/web/src/unrelated.test.ts": "export const ok = true;\n",
		"apps/web/convex/door.ts": "export const open = () => true;\n",
		"apps/web/convex/door.test.ts":
			'const modules = import.meta.glob("./**/*.*s");\nexport { modules };\n',
		"apps/web/convex/other.test.ts":
			'const modules = import.meta.glob("/convex/**/*.*s");\nexport { modules };\n',
		"packages/bun-pkg/package.json": JSON.stringify({
			name: "@test/bun-pkg",
			scripts: { test: "bun test" },
		}),
		"packages/bun-pkg/src/a.ts": "export const a = 1;\n",
		"packages/bun-pkg/src/a.test.ts":
			'import { a } from "./a";\nexport { a };\n',
	};
}

describe("planAffectedTests", () => {
	test("traces transitive imports and vi.mock without pulling unrelated tests", () => {
		const root = createFixtureRepository(baseFixture());
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["apps/web/src/leaf.ts"],
			deletedFiles: [],
		});
		expect(plan.mode).toBe("planned");
		expect(plan.packages).toEqual([
			{
				pkgDir: "apps/web",
				pkgName: "@test/web",
				mode: "files",
				reason: "2 transitively affected test file(s)",
				files: ["src/mocked.test.ts", "src/top.test.ts"],
			},
		]);
	});

	test("traces SCSS @use and cross-workspace barrel imports", () => {
		const root = createFixtureRepository(baseFixture());
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["packages/ui/src/tokens.scss"],
			deletedFiles: [],
		});
		expect(plan.mode).toBe("planned");
		expect(plan.packages).toEqual([
			{
				pkgDir: "apps/web",
				pkgName: "@test/web",
				mode: "files",
				reason: "1 transitively affected test file(s)",
				files: ["src/page.test.tsx"],
			},
			{
				pkgDir: "packages/ui",
				pkgName: "@test/ui",
				mode: "files",
				reason: "1 transitively affected test file(s)",
				files: ["src/Button.test.tsx"],
			},
		]);
	});

	test("traces Vite import.meta.glob for convex tests without pulling frontend tests", () => {
		const root = createFixtureRepository(baseFixture());
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["apps/web/convex/door.ts"],
			deletedFiles: [],
		});
		expect(plan.mode).toBe("planned");
		expect(plan.packages).toEqual([
			{
				pkgDir: "apps/web",
				pkgName: "@test/web",
				mode: "files",
				reason: "2 transitively affected test file(s)",
				files: ["convex/door.test.ts", "convex/other.test.ts"],
			},
		]);
	});

	test("falls back to full package suite on config/setup/schema/deletion changes", () => {
		const root = createFixtureRepository(baseFixture());
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["apps/web/convex/schema.ts"],
			deletedFiles: [],
		});
		expect(plan.mode).toBe("planned");
		expect(plan.packages).toEqual([
			{
				pkgDir: "apps/web",
				pkgName: "@test/web",
				mode: "full",
				reason: "package config/setup changed (apps/web/convex/schema.ts)",
				files: [],
			},
		]);
	});

	test("falls back to full suite for bun-test packages and root infrastructure changes", () => {
		const root = createFixtureRepository(baseFixture());
		const bunPlan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["packages/bun-pkg/src/a.ts"],
			deletedFiles: [],
		});
		expect(bunPlan.mode).toBe("planned");
		expect(bunPlan.packages[0]?.mode).toBe("full");

		const rootPlan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["bun.lock"],
			deletedFiles: [],
		});
		expect(rootPlan.mode).toBe("fallback-all");
	});

	test("ignores doc-only edits and flags scripts changes", () => {
		const root = createFixtureRepository(baseFixture());
		const plan = planAffectedTests({
			repoRoot: root,
			changedFiles: ["apps/web/AGENTS.md", "scripts/check-affected.ts"],
			deletedFiles: [],
		});
		expect(plan.mode).toBe("planned");
		expect(plan.scriptsChanged).toBe(true);
		expect(plan.packages).toEqual([]);
	});

	test("works cleanly on the real J-OS workspace graph", () => {
		const repositoryRoot = path.resolve(import.meta.dir, "../..");
		const plan = planAffectedTests({
			repoRoot: repositoryRoot,
			changedFiles: ["apps/web/convex/door.ts"],
			deletedFiles: [],
		});
		expect(plan.mode).toBe("planned");
		const webPlan = plan.packages.find(
			(packagePlan) => packagePlan.pkgName === "@j-os/web"
		);
		expect(webPlan).toBeDefined();
		if (webPlan?.mode !== "files") return;
		expect(webPlan.files).toContain("convex/door.test.ts");
		expect(webPlan.files.length).toBeLessThan(200);
	});
});
