import { beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import {
	ensureGaleBinary,
	formatFetchError,
	ROOT,
	STYLELINT_VERSION,
} from "./fetch.ts";

const PACKAGE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const PARITY_DIR = join(PACKAGE_DIR, "parity");
const LINT_PROBLEMS_EXIT = 2;
const STRICT_CONFIG_EXIT = 78;

type ClassSpec = { package: string; extension: string };
type Warning = {
	line: number;
	column: number;
	endLine?: number;
	endColumn?: number;
	rule: string;
	severity: string;
	text: string;
};
type LintRecord = {
	warnings: Warning[];
	parseErrors: unknown[];
	invalidOptionWarnings: unknown[];
	deprecations: unknown[];
	errored: boolean;
};

function walkFiles(directory: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(directory).sort()) {
		const full = join(directory, entry);
		if (statSync(full).isDirectory()) {
			out.push(...walkFiles(full));
		} else {
			out.push(full);
		}
	}
	return out;
}

function compareWarnings(left: Warning, right: Warning): number {
	return (
		left.line - right.line ||
		left.column - right.column ||
		(left.endLine ?? 0) - (right.endLine ?? 0) ||
		(left.endColumn ?? 0) - (right.endColumn ?? 0) ||
		left.rule.localeCompare(right.rule) ||
		left.severity.localeCompare(right.severity) ||
		left.text.localeCompare(right.text)
	);
}

function normalize(record: LintRecord): LintRecord {
	return {
		warnings: [...record.warnings].sort(compareWarnings),
		parseErrors: record.parseErrors,
		invalidOptionWarnings: record.invalidOptionWarnings,
		deprecations: record.deprecations,
		errored: record.errored,
	};
}

let galeBin = "";

function assertClassMatchesGoldens(klass: string, spec: ClassSpec): void {
	const fixtureRoot = join(PARITY_DIR, "fixtures", klass);
	const goldenRoot = join(PARITY_DIR, "golden", klass);
	const fixtures = walkFiles(fixtureRoot);
	const packageDirectory = join(ROOT, spec.package);

	for (const fixturePath of fixtures) {
		const relativePath = relative(fixtureRoot, fixturePath);
		const goldenPath = join(goldenRoot, `${relativePath}.json`);
		const golden = normalize(
			JSON.parse(readFileSync(goldenPath, "utf8")) as LintRecord
		);
		const code = readFileSync(fixturePath, "utf8");
		const virtualFile = join(
			packageDirectory,
			"src/fixtures",
			relativePath
		);

		const run = spawnSync(
			galeBin,
			[
				"--stdin",
				"--stdin-filename",
				virtualFile,
				"--config",
				join(packageDirectory, "gale.yaml"),
				"--strict-config",
				"--stylelint-version",
				STYLELINT_VERSION,
				"--formatter",
				"json",
			],
			{ cwd: packageDirectory, input: code, encoding: "utf8" }
		);
		expect(run.error).toBeUndefined();
		expect([0, LINT_PROBLEMS_EXIT]).toContain(run.status ?? -1);
		const parsed = JSON.parse(run.stdout) as LintRecord[];
		const first = parsed[0];
		expect(first).toBeDefined();
		if (first === undefined) continue;
		expect(normalize(first)).toEqual(golden);
	}
}

beforeAll(async () => {
	const result = await ensureGaleBinary(ROOT);
	if (result.isErr()) {
		throw new Error(`gale: ${formatFetchError(result.error)}`);
	}
	galeBin = result.value;
});

const classes = JSON.parse(
	readFileSync(join(PARITY_DIR, "classes.json"), "utf8")
) as Record<string, ClassSpec>;

describe("Gale vs Stylelint 17.16.0 parity fixtures", () => {
	for (const [klass, spec] of Object.entries(classes)) {
		const fixtureCount = walkFiles(
			join(PARITY_DIR, "fixtures", klass)
		).length;
		test(`${klass} (${fixtureCount} fixtures) matches Stylelint 17.16.0 goldens`, () => {
			assertClassMatchesGoldens(klass, spec);
		});
	}
});

describe("Gale CLI & strict config enforcement", () => {
	test("rejects unknown core rules, unknown plugin rules, unknown plugins, invalid options, and unknown config keys", () => {
		const workDirectory = mkdtempSync(join(tmpdir(), "gale-strict-"));
		try {
			const sampleFile = join(workDirectory, "sample.scss");
			writeFileSync(sampleFile, ".a {\n\tdisplay: block;\n}\n");

			function runWithConfig(name: string, yaml: string) {
				const configPath = join(workDirectory, name);
				writeFileSync(configPath, yaml);
				return spawnSync(
					galeBin,
					[
						sampleFile,
						"--config",
						configPath,
						"--strict-config",
						"--stylelint-version",
						STYLELINT_VERSION,
					],
					{ encoding: "utf8" }
				);
			}

			const unknownCore = runWithConfig(
				"unknown-core.yaml",
				'rules:\n  "no-such-rule-anywhere": true\n'
			);
			expect(unknownCore.status).toBe(LINT_PROBLEMS_EXIT);
			expect(unknownCore.stdout).toContain(
				"Unknown rule no-such-rule-anywhere"
			);

			const unknownPluginRule = runWithConfig(
				"unknown-plugin-rule.yaml",
				'rules:\n  "custom-plugin/no-such-rule": true\n'
			);
			expect(unknownPluginRule.status).toBe(STRICT_CONFIG_EXIT);

			const unknownPlugin = runWithConfig(
				"unknown-plugin.yaml",
				'plugins:\n  - stylelint-unknown-plugin\nrules:\n  "block-no-empty": true\n'
			);
			expect(unknownPlugin.status).toBe(STRICT_CONFIG_EXIT);

			const invalidOption = runWithConfig(
				"invalid-option.yaml",
				'rules:\n  "color-hex-length": "not-valid"\n'
			);
			expect(invalidOption.status).toBe(LINT_PROBLEMS_EXIT);
			expect(invalidOption.stdout).toContain("Invalid Option");

			const unknownKey = runWithConfig(
				"unknown-key.yaml",
				'unsupportedTopLevelKey: true\nrules:\n  "block-no-empty": true\n'
			);
			expect(unknownKey.status).toBe(STRICT_CONFIG_EXIT);
		} finally {
			rmSync(workDirectory, { recursive: true, force: true });
		}
	});

	test("honours --max-warnings 0, --allow-empty-input, --cache, and --formatter github", () => {
		const workDirectory = mkdtempSync(join(tmpdir(), "gale-cli-"));
		try {
			const webConfig = join(ROOT, "apps/web/gale.yaml");

			const emptyRun = spawnSync(
				galeBin,
				[
					join(workDirectory, "missing/**/*.scss"),
					"--allow-empty-input",
					"--config",
					webConfig,
					"--strict-config",
					"--stylelint-version",
					STYLELINT_VERSION,
				],
				{ encoding: "utf8" }
			);
			expect(emptyRun.status).toBe(0);

			const warnFile = join(workDirectory, "warn.scss");
			writeFileSync(warnFile, ".a {\n\tcolor: var(--x) !important;\n}\n");
			const warnRun = spawnSync(
				galeBin,
				[
					warnFile,
					"--max-warnings",
					"0",
					"--formatter",
					"github",
					"--config",
					webConfig,
					"--strict-config",
					"--stylelint-version",
					STYLELINT_VERSION,
				],
				{ encoding: "utf8" }
			);
			expect(warnRun.status).toBe(LINT_PROBLEMS_EXIT);
			expect(warnRun.stdout).toContain("::warning file=");
			expect(warnRun.stdout).toContain("declaration-no-important");
			expect(warnRun.stdout).toContain("title=Stylelint problem::");

			const cleanFile = join(workDirectory, "clean.scss");
			const cacheFile = join(workDirectory, ".gale_cache");
			writeFileSync(cleanFile, ".a {\n\tdisplay: block;\n}\n");
			const cold = spawnSync(
				galeBin,
				[
					cleanFile,
					"--cache",
					"--cache-location",
					cacheFile,
					"--config",
					webConfig,
					"--strict-config",
					"--stylelint-version",
					STYLELINT_VERSION,
				],
				{ encoding: "utf8" }
			);
			expect(cold.status).toBe(0);
			expect(statSync(cacheFile).isFile()).toBe(true);

			writeFileSync(cleanFile, ".a {\n\tcolor: #ffffff;\n}\n");
			const invalidated = spawnSync(
				galeBin,
				[
					cleanFile,
					"--cache",
					"--cache-location",
					cacheFile,
					"--config",
					webConfig,
					"--strict-config",
					"--stylelint-version",
					STYLELINT_VERSION,
				],
				{ encoding: "utf8" }
			);
			expect(invalidated.status).toBe(LINT_PROBLEMS_EXIT);
		} finally {
			rmSync(workDirectory, { recursive: true, force: true });
		}
	});
});
