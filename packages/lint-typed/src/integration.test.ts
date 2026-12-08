/**
 * Every rule the runner wires, seeded: a violation for each rule is written
 * under a gitignored scratch folder inside the package it is wired for, and the
 * runner (run as the package's own lint script runs it, scoped to the seeds)
 * must report that rule on that file. This proves the rule scopes in each
 * lint-typed.config.ts, not only the payload they build.
 *
 * Needs a tsgolint binary: JOS_TSGOLINT, or the pinned release already in
 * .cache/tsgolint (run `bun run lint:typed` once to fetch it). Without one the
 * suite is skipped with a notice.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import { resolveTarget } from "./fetch.ts";
import pinFile from "./pin.json";

const ROOT = resolve(import.meta.dir, "../../..");
const CLI = join(ROOT, "packages/lint-typed/src/cli.ts");
const SCRATCH = "lint-typed-scratch";
/** Where the pinned binary for this platform sits in the cache, if the platform has one. */
function cachedBinary(): string | undefined {
	const target = resolveTarget(process.platform, process.arch, pinFile);
	if (target.isErr()) return undefined;
	return join(ROOT, ".cache/tsgolint", target.value.sha, "tsgolint");
}

/** The binary the seeded run uses, or undefined when none is available. */
function binaryPath(): string | undefined {
	const override = process.env.JOS_TSGOLINT;
	if (override !== undefined && override !== "") return override;
	const cached = cachedBinary();
	return cached !== undefined && existsSync(cached) ? cached : undefined;
}

/** One violation: the file to write under `dir` and the rule it must trigger. */
type Seed = { dir: string; path: string; code: string; rule: string };

const SEEDS: Seed[] = [
	{
		dir: "apps/web",
		path: `src/${SCRATCH}/must-use.ts`,
		code: `import { ok, type Result } from "neverthrow";\nconst make = (): Result<number, string> => ok(1);\nexport function run(): void {\n\tmake();\n}\n`,
		rule: "must-use-result",
	},
	{
		dir: "apps/web",
		path: `src/${SCRATCH}/try.ts`,
		code: `export function run(): void {\n\ttry {\n\t\tvoid 1;\n\t} catch {\n\t\tvoid 2;\n\t}\n}\n`,
		rule: "no-try",
	},
	{
		dir: "apps/web",
		path: `src/${SCRATCH}/throw.ts`,
		code: `export function run(): void {\n\tthrow new Error("x");\n}\n`,
		rule: "no-throw",
	},
	{
		dir: "apps/web",
		path: `src/${SCRATCH}/style.tsx`,
		code: `export const el = <div style={{ color: "red" }} />;\n`,
		rule: "no-inline-style",
	},
	{
		dir: "apps/web",
		path: `src/${SCRATCH}/morph.tsx`,
		code: `export const el = <div data-morph-x="1" />;\n`,
		rule: "no-data-morph-attribute",
	},
	{
		dir: "apps/web",
		path: `src/${SCRATCH}/ambient.ts`,
		code: `export {};\ndeclare global {\n\tinterface Window {\n\t\tx?: number;\n\t}\n}\n`,
		rule: "ambient-in-dts",
	},
	{
		dir: "apps/web",
		path: `src/${SCRATCH}/transaction.ts`,
		code: `declare const saver: { mutateAsync(input: { id: string }): Promise<void> };\nexport const saveAll = (ids: string[]) =>\n\tPromise.all(ids.map((id) => saver.mutateAsync({ id })));\n`,
		rule: "no-client-transactions",
	},
	{
		dir: "apps/web",
		path: `src/${SCRATCH}/domain.ts`,
		code: `import type { Invoice } from "../../convex/${SCRATCH}/model.ts";\ndeclare const invoice: Invoice;\nexport const isPaid = invoice.state === "paid";\n`,
		rule: "no-domain-decisions",
	},
	{
		dir: "apps/web",
		path: `src/shell/${SCRATCH}/layer.ts`,
		code: `import { useRole } from "../../routing/useRole.ts";\nexport const role = useRole;\n`,
		rule: "boundaries-dependencies",
	},
	{
		dir: "apps/web",
		path: `src/${SCRATCH}/unknown.ts`,
		code: `export const loose = 1;\n`,
		rule: "boundaries-no-unknown-files",
	},
	{
		dir: "apps/web",
		path: `convex/${SCRATCH}/gated.ts`,
		code: `export const e = rawQuery({});\n`,
		rule: "gated-endpoints",
	},
	{
		dir: "apps/web",
		path: `convex/${SCRATCH}/collect.ts`,
		code: `export const bad = mutation({ handler: async (ctx) => ctx.db.query("perks").collect() });\n`,
		rule: "no-collect-in-mutation",
	},
	{
		dir: "apps/web",
		path: `convex/${SCRATCH}/model.ts`,
		code: `export type Invoice = { state: "paid" | "open" };\n`,
		rule: "",
	},
	{
		dir: "apps/web",
		path: `src/${SCRATCH}/directive.ts`,
		code: `// tsgolint-disable-next-line must-use-result -- nothing here discards a Result\nexport const fine = 1;\n// tsgolint-disable must-use-result -- a line comment is not a block\nexport const other = 2;\n`,
		rule: "unused-tsgolint-directive",
	},
	{
		dir: "packages/design-system",
		path: `src/${SCRATCH}/backend.ts`,
		code: `export const backendId = (row: { _id: string }) => row._id;\n`,
		rule: "no-backend-id-access",
	},
	{
		dir: "apps/tv",
		path: `src/${SCRATCH}/compat.ts`,
		code: `export const ref = new WeakRef({});\n`,
		rule: "compat",
	},
	{
		dir: "scripts",
		path: `${SCRATCH}/try.ts`,
		code: `export function run(): void {\n\ttry {\n\t\tvoid 1;\n\t} catch {\n\t\tvoid 2;\n\t}\n}\n`,
		rule: "no-try",
	},
];

type Finding = { file: string; rule: string };

/** Writes every seed, then removes the scratch folders. */
function writeSeeds(): void {
	for (const seed of SEEDS) {
		const absolute = join(ROOT, seed.dir, seed.path);
		mkdirSync(dirname(absolute), { recursive: true });
		writeFileSync(absolute, seed.code);
	}
}

/** The scratch folder a seed is written into, inside its package. */
function scratchOf(seed: Seed): string {
	const end = seed.path.indexOf(SCRATCH) + SCRATCH.length;
	return join(ROOT, seed.dir, seed.path.slice(0, end));
}

function removeSeeds(): void {
	const folders = new Set(SEEDS.map((seed) => scratchOf(seed)));
	for (const folder of folders) {
		rmSync(folder, { recursive: true, force: true });
	}
}

/** The findings the runner reports for the seeds of one package, run from that package. */
async function runFor(directory: string, binary: string): Promise<Finding[]> {
	const seeds = SEEDS.filter((seed) => seed.dir === directory);
	const paths = seeds.map((seed) => seed.path);
	const child = Bun.spawn(["bun", CLI, "--format", "json", ...paths], {
		cwd: join(ROOT, directory),
		env: { ...process.env, JOS_TSGOLINT: binary },
		stdout: "pipe",
		stderr: "pipe",
	});
	const stdout = await new Response(child.stdout).text();
	await child.exited;
	return JSON.parse(stdout) as Finding[];
}

const binary = binaryPath();
if (binary === undefined) {
	console.warn(
		"integration: skipped, no tsgolint binary (set JOS_TSGOLINT or run bun run lint:typed once to fetch the pinned one)"
	);
}

describe.skipIf(binary === undefined)(
	"every wired rule fires in its package",
	() => {
		beforeAll(writeSeeds);
		afterAll(removeSeeds);

		const directories = [...new Set(SEEDS.map((seed) => seed.dir))];
		for (const directory of directories) {
			test(`the seeds of ${directory} report their rules`, async () => {
				const findings = await runFor(directory, binary ?? "");
				for (const seed of SEEDS.filter(
					(candidate) => candidate.dir === directory
				)) {
					if (seed.rule === "") continue;
					const file = relative(
						ROOT,
						join(ROOT, seed.dir, seed.path)
					);
					expect(
						findings.some(
							(finding) =>
								finding.file === file &&
								finding.rule === seed.rule
						),
						`${seed.rule} on ${file}`
					).toBe(true);
				}
			});
		}
	}
);
