import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dir, "../..");
const BASE = join(REPO_ROOT, "packages/config-typescript/base.json");
const REQUIRED_FLAGS = [
	"noImplicitOverride",
	"erasableSyntaxOnly",
	"exactOptionalPropertyTypes",
];

type TsConfig = {
	extends?: string;
	files?: string[];
	compilerOptions?: Record<string, unknown>;
};

// tsconfig files are JSONC: comments and trailing commas.
function readConfig(path: string): TsConfig {
	return Bun.JSONC.parse(readFileSync(path, "utf8")) as TsConfig;
}

function resolveExtends(from: string, target: string): string {
	return target.startsWith(".")
		? resolve(dirname(from), target)
		: join(REPO_ROOT, "packages", target.replace("@j-os/", ""));
}

function chain(path: string): string[] {
	const config = readConfig(path);
	if (config.extends === undefined) return [path];
	return [path, ...chain(resolveExtends(path, config.extends))];
}

const projects = [
	...new Bun.Glob("{apps,packages}/*/**/tsconfig*.json").scanSync({
		cwd: REPO_ROOT,
	}),
	...new Bun.Glob("scripts/tsconfig*.json").scanSync({ cwd: REPO_ROOT }),
]
	.filter((path) => !path.includes("node_modules"))
	.filter((path) => path !== relative(REPO_ROOT, BASE))
	// A solution file with only references compiles nothing.
	.filter((path) => readConfig(join(REPO_ROOT, path)).files?.length !== 0)
	.toSorted();

describe("every TypeScript project", () => {
	test("finds the projects", () => {
		expect(projects.length).toBeGreaterThan(10);
	});

	for (const project of projects) {
		const path = join(REPO_ROOT, project);

		test(`${project} extends the base`, () => {
			expect(chain(path)).toContain(BASE);
		});

		test(`${project} keeps every required flag on`, () => {
			for (const file of chain(path)) {
				const options = readConfig(file).compilerOptions ?? {};
				for (const flag of REQUIRED_FLAGS) {
					expect(options[flag], `${file} sets ${flag}`).not.toBe(
						false
					);
				}
			}
		});
	}

	test("the base turns every required flag on", () => {
		const options = readConfig(BASE).compilerOptions ?? {};
		for (const flag of REQUIRED_FLAGS) expect(options[flag]).toBe(true);
	});
});
