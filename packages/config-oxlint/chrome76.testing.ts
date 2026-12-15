import { spawnSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { chrome76DomApis, resolveOwner } from "./chrome76.ts";

/** The repo root: this file is packages/config-oxlint/chrome76.testing.ts. */
const REPO = resolve(import.meta.dirname, "../..");
const LINT_TYPED = join(REPO, "packages/lint-typed/src/cli.ts");
const TOOL_ERROR_EXIT = 2;

/** Linting real code through the real config takes seconds the first time. */
const TIMEOUT_MS = 60_000;

/** The fixture is written into the package's src/ so the package's own overrides apply to it. */
const FIXTURE = "chrome76.fixture.ts";

/** The oxlint rule a compat finding is reported under, by the name lint:typed uses. */
const COMPAT = "compat";

type Diagnostic = { code: string; message: string; help?: string };

type TypedFinding = { rule: string; message: string };

function lintOxlint(root: string, fixture: string): Diagnostic[] {
	const run = spawnSync(
		// tsgolint-disable-next-line no-os-command-from-path -- bunx is the developer's own runner, as every package script uses
		"bunx",
		[
			"--bun",
			"oxlint",
			"-c",
			`${root}/.oxlintrc.json`,
			"--format",
			"json",
			`src/${fixture}`,
		],
		{ cwd: root, encoding: "utf8" }
	);
	const report = JSON.parse(run.stdout) as {
		diagnostics: Diagnostic[];
	};
	return report.diagnostics;
}

/** The typed rules (lint:typed, through the tsrs-lint binary JOS_TSRS_LINT names, if set). */
function lintTyped(path: string): Diagnostic[] {
	const run = spawnSync(
		// tsgolint-disable-next-line no-os-command-from-path -- bun is the developer's own runtime, as every package script uses
		"bun",
		[LINT_TYPED, "--format", "json", relative(REPO, path)],
		{ cwd: REPO, encoding: "utf8", env: process.env }
	);
	expect({ status: run.status, stderr: run.stderr }).not.toMatchObject({
		status: TOOL_ERROR_EXIT,
	});
	const findings = JSON.parse(run.stdout) as TypedFinding[];
	return findings.map((finding) => ({
		code: finding.rule,
		message: finding.message,
	}));
}

/** Lints `code` as src/FIXTURE of `root`, through `root`'s .oxlintrc.json and the typed rules. */
function lintFixture(root: string, code: string): Diagnostic[] {
	const path = fixturePath(root);
	writeFileSync(path, code);
	return [...lintOxlint(root, FIXTURE), ...lintTyped(path)];
}

function fixturePath(root: string): string {
	return `${root}/src/${FIXTURE}`;
}

function hasDiagnostic(diagnostics: Diagnostic[], code: string): boolean {
	return diagnostics.some((diagnostic) => diagnostic.code === code);
}

function describeCompat(root: string): void {
	describe("Chrome 76 oxlint: compat", () => {
		it(
			"compat flags an API the target lacks and nothing polyfills",
			() => {
				expect(
					lintFixture(root, "new Intl.Segmenter();\n").map(
						(diagnostic) => diagnostic.message
					)
				).toContain("Intl.Segmenter() is not supported in Chrome 76");
			},
			TIMEOUT_MS
		);

		// The build polyfills these (core-js), so lint must agree with it.
		it.each([
			"Object.hasOwn({}, 'a');",
			"await Promise.any([]);",
			"structuredClone({});",
			"[].at(0);",
			"''.replaceAll('a', 'b');",
		])(
			"does not report the polyfilled %s",
			(code) => {
				expect(
					hasDiagnostic(lintFixture(root, `${code}\n`), COMPAT)
				).toBe(false);
			},
			TIMEOUT_MS
		);
	});
}

function describeBans(root: string): void {
	describe("Chrome 76 oxlint: bans", () => {
		// Each API below is one that nothing polyfills and compat does not know.
		// If compat starts reporting one, the second assertion fails: drop its
		// entry from chrome76.data.json.
		it.each([
			"document.body.replaceChildren();",
			"AbortSignal.timeout(1);",
			"AbortSignal.any([]);",
			'document.createElement("dialog").showModal();',
			'document.createElement("form").requestSubmit();',
			"document.startViewTransition(() => {});",
			"globalThis.crypto.randomUUID();",
		])(
			"the hand-kept ban fires and compat stays silent: %s",
			(code) => {
				const diagnostics = lintFixture(root, `${code}\n`);
				expect(
					hasDiagnostic(
						diagnostics,
						"eslint(no-restricted-properties)"
					)
				).toBe(true);
				expect(hasDiagnostic(diagnostics, COMPAT)).toBe(false);
			},
			TIMEOUT_MS
		);

		// This package's no-restricted-properties list replaces the shared one, so
		// it must repeat the shared bans.
		it.each(["_unsafeUnwrap", "_unsafeUnwrapErr"])(
			"keeps the shared ban on %s",
			(method) => {
				const code = `declare const result: { ${method}(): number };\nresult.${method}();\n`;
				expect(
					hasDiagnostic(
						lintFixture(root, code),
						"eslint(no-restricted-properties)"
					)
				).toBe(true);
			},
			TIMEOUT_MS
		);

		it.each(
			chrome76DomApis.flatMap(({ owners, property }) =>
				owners.map((owner) => [owner, property] as const)
			)
		)("the test setup removes %s.%s", (owner, property) => {
			const target = resolveOwner(owner);
			// An owner this test runtime does not have has nothing to remove.
			if (target === undefined) return;
			expect(
				(target as Record<string, unknown>)[property]
			).toBeUndefined();
		});
	});
}

/**
 * The shared Chrome 76 lint suite of a TV package (call it from the package's
 * compat.test.ts; vitest globals). `root` is the package directory whose
 * .oxlintrc.json is the config under test. Each case writes fixture code into
 * src/, lints it with `oxlint -c <root>/.oxlintrc.json` and with lint:typed,
 * merges the findings, and removes the file.
 */
export function describeChrome76Oxlint(root: string): void {
	// After every test, also a failed one, so no fixture stays in the checkout.
	afterEach(() => {
		rmSync(fixturePath(root), { force: true });
	});
	describeCompat(root);
	describeBans(root);
}
