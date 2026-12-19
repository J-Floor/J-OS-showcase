import { spawnSync } from "node:child_process";

import { describe, expect, it } from "vitest";

import {
	ensureGaleBinary,
	formatFetchError,
	ROOT,
	STYLELINT_VERSION,
} from "./src/fetch.ts";

/** Linting real CSS through the real config takes a moment the first time. */
const TIMEOUT_MS = 60_000;
const LINT_PROBLEMS_EXIT = 2;

const CSS_RULES = new Set([
	"plugin/no-unsupported-browser-features",
	"property-disallowed-list",
	"declaration-property-value-disallowed-list",
	"selector-pseudo-class-disallowed-list",
]);

const BANNED_DECLARATIONS = [
	"aspect-ratio: 1",
	"translate: 1px",
	"rotate: 1deg",
	"scale: 2",
	"accent-color: red",
	"contain-intrinsic-size: 1px",
	"contain-intrinsic-inline-size: 1px",
	"overscroll-behavior-inline: contain",
	"overflow-inline: hidden",
	"overflow: clip",
	"overflow-x: clip",
	"text-decoration-thickness: 2px",
	"text-underline-offset: 2px",
	"float: inline-start",
	"clear: inline-end",
];

const ALLOWED_DECLARATIONS = [
	"inset: 0",
	"margin-inline: 1px",
	"padding-block: 1px",
	"border-inline: 1px solid red",
	"inline-size: 1px",
	"margin-block-start: 1px",
	"overflow: hidden",
	"float: left",
	"text-decoration: underline",
];

type GaleWarning = { rule: string; text: string };
type GaleResult = { warnings: GaleWarning[] };

let cachedBinary: Promise<string> | undefined;

async function resolveGaleBinary(): Promise<string> {
	const result = await ensureGaleBinary(ROOT);
	expect(
		result.isOk(),
		result.isErr() ? formatFetchError(result.error) : ""
	).toBe(true);
	return result.isOk() ? result.value : "";
}

function galeBinary(): Promise<string> {
	cachedBinary ??= resolveGaleBinary();
	return cachedBinary;
}

function rule(declaration: string): string {
	return `.a {\n\t${declaration};\n}\n`;
}

async function lintCss(root: string, code: string): Promise<string[]> {
	const binary = await galeBinary();
	const run = spawnSync(
		binary,
		[
			"--stdin",
			"--stdin-filename",
			`${root}/src/fixture.css`,
			"--config",
			`${root}/gale.yaml`,
			"--strict-config",
			"--stylelint-version",
			STYLELINT_VERSION,
			"--formatter",
			"json",
		],
		{ cwd: root, input: code, encoding: "utf8" }
	);
	expect(run.error).toBeUndefined();
	expect(
		[0, LINT_PROBLEMS_EXIT],
		`gale exited with ${String(run.status)}: ${run.stderr || run.stdout}`
	).toContain(run.status ?? -1);
	const results = JSON.parse(run.stdout) as GaleResult[];
	return (results[0]?.warnings ?? [])
		.filter((warning) => CSS_RULES.has(warning.rule))
		.map((warning) => warning.text);
}

function describeBannedFeatures(root: string): void {
	it(
		"the plugin flags flex gap in the same rule",
		async () => {
			const warnings = await lintCss(
				root,
				".a {\n\tdisplay: flex;\n\tgap: 1px;\n}\n"
			);
			expect(
				warnings.some((text) =>
					text.includes('"flexbox-gap" is not supported by Chrome 76')
				)
			).toBe(true);
		},
		TIMEOUT_MS
	);

	// Neither the plugin nor the build's LightningCSS handles these, or the
	// plugin's feature group is ignored because the build lowers most of it.
	it.each(BANNED_DECLARATIONS)(
		"bans %s",
		async (declaration) => {
			const warnings = await lintCss(root, rule(declaration));
			expect(warnings).toHaveLength(1);
			expect(warnings[0]).toContain("Chrome 76");
		},
		TIMEOUT_MS
	);

	// column-gap also draws a plugin report (multicolumn), so look for the ban.
	it.each(["gap: 1px", "row-gap: 1px", "column-gap: 1px"])(
		"bans %s outright",
		async (declaration) => {
			const warnings = await lintCss(root, rule(declaration));
			expect(
				warnings.some((text) => text.includes("It has no flex gap"))
			).toBe(true);
		},
		TIMEOUT_MS
	);

	it(
		"bans :where()",
		async () => {
			const warnings = await lintCss(
				root,
				":where(.a, .b) {\n\tcolor: red;\n}\n"
			);
			expect(warnings).toHaveLength(1);
			expect(warnings[0]).toContain("Chrome 76");
		},
		TIMEOUT_MS
	);
}

function describeAllowedFeatures(root: string): void {
	// The build lowers these (inset, logical shorthands, nesting, :is) or
	// Chrome 76 supports them.
	it.each(ALLOWED_DECLARATIONS)(
		"allows %s",
		async (declaration) => {
			expect(await lintCss(root, rule(declaration))).toEqual([]);
		},
		TIMEOUT_MS
	);

	it(
		"allows nesting and :is()",
		async () => {
			expect(
				await lintCss(
					root,
					".a {\n\t& .b {\n\t\tcolor: red;\n\t}\n}\n:is(.a, .b) {\n\tcolor: red;\n}\n"
				)
			).toEqual([]);
		},
		TIMEOUT_MS
	);
}

/**
 * The shared Chrome 76 style-lint suite of a TV package (call it from the
 * package's compat.test.ts). `root` is the package directory.
 */
export function describeChrome76Stylelint(root: string): void {
	describe("Chrome 76 Stylelint", () => {
		describeBannedFeatures(root);
		describeAllowedFeatures(root);
	});
}
