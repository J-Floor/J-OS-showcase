import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import path from "node:path";

import { planAffectedTests } from "./plan.ts";
import { writeRepository } from "./testRepository.ts";

type Entry = [string, string, Record<string, unknown>, string];

/** A registry entry of the lockfile, as bun writes it. */
function entry(id: string, dependencies: Record<string, string> = {}): Entry {
	return [id, "", { dependencies }, `sha512-${id}`];
}

const PACKAGES: Record<string, Entry> = {
	left: entry("left@1.0.0", { shared: "^1.0.0" }),
	right: entry("right@1.0.0", { shared: "^2.0.0" }),
	shared: entry("shared@1.0.0"),
	"right/shared": entry("shared@2.0.0"),
	tool: entry("tool@1.0.0"),
	plugin: entry("plugin@1.0.0"),
};

type Lock = {
	lockfileVersion: number;
	workspaces: Record<string, unknown>;
	catalog: Record<string, string>;
	patchedDependencies: Record<string, string>;
	packages: Record<string, Entry>;
};

function lockOf(
	packages: Record<string, Entry> = {},
	others: Partial<Lock> = {}
): string {
	const lock: Lock = {
		lockfileVersion: 2,
		workspaces: {
			"": { name: "root", devDependencies: { tool: "1" } },
			"apps/left": { name: "@t/left", dependencies: { left: "1" } },
			"apps/right": { name: "@t/right", dependencies: { right: "1" } },
			"apps/top": {
				name: "@t/top",
				dependencies: { "@t/left": "workspace:*" },
			},
			"packages/config-vite": {
				name: "@t/config-vite",
				dependencies: { plugin: "1" },
			},
		},
		catalog: { left: "1.0.0" },
		patchedDependencies: { "right@1.0.0": "patches/right.patch" },
		packages: { ...PACKAGES, ...packages },
		...others,
	};
	// Bun writes trailing commas.
	return JSON.stringify(lock, null, 2).replaceAll(/([\]}"])\n/g, "$1,\n");
}

function manifest(name: string, dependencies: Record<string, string>): string {
	return JSON.stringify({
		name,
		dependencies,
		scripts: { test: "vitest run" },
	});
}

function rootManifest(left: string, scripts: Record<string, string> = {}) {
	return JSON.stringify({
		name: "root",
		workspaces: { packages: ["apps/*"], catalog: { left } },
		patchedDependencies: { "right@1.0.0": "patches/right.patch" },
		scripts,
	});
}

const BASE: Record<string, string> = {
	"package.json": rootManifest("1.0.0"),
	"bun.lock": lockOf(),
	"patches/right.patch": "patch v1\n",
	"node_modules/.bun/left@1.0.0/package.json": "{}\n",
	"apps/left/package.json": manifest("@t/left", { left: "1" }),
	"apps/left/src/a.test.ts": "export const a = 1;\n",
	"apps/right/package.json": manifest("@t/right", { right: "1" }),
	"apps/right/src/a.test.ts": "export const a = 1;\n",
	"apps/top/package.json": manifest("@t/top", { "@t/left": "workspace:*" }),
	"apps/top/src/a.test.ts": "export const a = 1;\n",
	"packages/config-vite/package.json": manifest("@t/config-vite", {
		plugin: "1",
	}),
};

/** The plan for a branch that turned the base repository into one with `edits`. */
function planFor(
	edits: Record<string, string>,
	base: Record<string, string | undefined> = BASE
) {
	const root = writeRepository(BASE, "jos-dependency-changes-");
	for (const [file, text] of Object.entries(edits)) {
		writeFileSync(path.join(root, file), text);
	}
	return planAffectedTests({
		repoRoot: root,
		changedFiles: Object.keys(edits),
		deletedFiles: [],
		readBase: (file) => base[file],
	});
}

function packagesOf(plan: ReturnType<typeof planFor>): string[] {
	return plan.packages.map(({ pkgDir }) => pkgDir);
}

describe("a dependency change runs the workspaces that use the package", () => {
	test("a direct dependency, and the workspaces that use that workspace", () => {
		const plan = planFor({
			"bun.lock": lockOf({ left: entry("left@1.0.1", { shared: "1" }) }),
		});
		expect(plan.mode).toBe("planned");
		expect(packagesOf(plan)).toEqual(["apps/left", "apps/top"]);
		expect(plan.packages[0]?.reason).toBe(
			"installed packages changed (bun.lock)"
		);
	});

	test("a transitive dependency reaches only the users of that copy", () => {
		const nested = planFor({
			"bun.lock": lockOf({ "right/shared": entry("shared@2.0.1") }),
		});
		expect(packagesOf(nested)).toEqual(["apps/right"]);
		const hoisted = planFor({
			"bun.lock": lockOf({ shared: entry("shared@1.0.1") }),
		});
		expect(packagesOf(hoisted)).toEqual(["apps/left", "apps/top"]);
	});

	test("the same version from another archive counts", () => {
		const moved: Entry = ["right@1.0.0", "", {}, "sha512-other"];
		const plan = planFor({ "bun.lock": lockOf({ right: moved }) });
		expect(packagesOf(plan)).toEqual(["apps/right"]);
	});

	test("a catalog edit in the root manifest goes with the lockfile", () => {
		const plan = planFor({
			"package.json": rootManifest("1.0.1"),
			"bun.lock": lockOf(
				{ left: entry("left@1.0.1", { shared: "1" }) },
				{ catalog: { left: "1.0.1" } }
			),
		});
		expect(plan.mode).toBe("planned");
		expect(packagesOf(plan)).toEqual(["apps/left", "apps/top"]);
	});

	test("an edited patch reaches the users of the patched package", () => {
		const plan = planFor({ "patches/right.patch": "patch v2\n" });
		expect(plan.mode).toBe("planned");
		expect(packagesOf(plan)).toEqual(["apps/right"]);
	});

	test("a package that nothing uses runs nothing", () => {
		const plan = planFor({
			"bun.lock": lockOf({ unused: entry("unused@1.0.0") }),
		});
		expect(plan.mode).toBe("planned");
		expect(plan.packages).toEqual([]);
	});
});

describe("a dependency change that reaches everything, or that nothing explains, runs everything", () => {
	const bump = lockOf({ left: entry("left@1.0.1", { shared: "1" }) });

	test.each<[string, Record<string, string>]>([
		[
			"a package of the root",
			{ "bun.lock": lockOf({ tool: entry("tool@1.0.1") }) },
		],
		[
			"a package of a tree that shapes every run",
			{ "bun.lock": lockOf({ plugin: entry("plugin@1.0.1") }) },
		],
		[
			"the lockfile's format",
			{ "bun.lock": lockOf({}, { lockfileVersion: 3 }) },
		],
		["a lockfile that does not parse", { "bun.lock": "{" }],
		[
			"another field of the root manifest",
			{
				"bun.lock": bump,
				"package.json": rootManifest("1.0.1", { dev: "x" }),
			},
		],
		[
			"a catalog edit without a new lockfile",
			{ "package.json": rootManifest("1.0.1") },
		],
		[
			"a patch that the lockfile does not name",
			{ "bun.lock": bump, "patches/other.patch": "x\n" },
		],
		["another root trigger", { "bun.lock": bump, "turbo.json": "{}\n" }],
	])("%s", (_label, edits) => {
		expect(planFor(edits).mode).toBe("fallback-all");
	});

	test("a base without a lockfile", () => {
		expect(planFor({ "bun.lock": bump }, {}).mode).toBe("fallback-all");
	});
});
