import stylelint from "stylelint";

/** Linting real CSS through the real config takes a moment the first time. */
const TIMEOUT_MS = 60_000;

const CSS_RULES = new Set([
	"plugin/no-unsupported-browser-features",
	"property-disallowed-list",
	"declaration-property-value-disallowed-list",
	"selector-pseudo-class-disallowed-list",
]);

/**
 * The shared Chrome 76 Stylelint suite of a TV package (call it from the
 * package's compat.test.ts; vitest globals). `root` is the package directory.
 */
export function describeChrome76Stylelint(root: string): void {
	async function lintCss(code: string): Promise<string[]> {
		const result = await stylelint.lint({
			code,
			codeFilename: `${root}/src/fixture.css`,
			configFile: `${root}/stylelint.config.js`,
		});
		return (result.results[0]?.warnings ?? [])
			.filter((warning) => CSS_RULES.has(warning.rule))
			.map((warning) => warning.text);
	}
	const rule = (declaration: string) => `.a {\n\t${declaration};\n}\n`;

	describe("Chrome 76 Stylelint", () => {
		it(
			"the plugin flags flex gap in the same rule",
			async () => {
				const warnings = await lintCss(
					".a {\n\tdisplay: flex;\n\tgap: 1px;\n}\n"
				);
				expect(
					warnings.some((text) =>
						text.includes(
							'"flexbox-gap" is not supported by Chrome 76'
						)
					)
				).toBe(true);
			},
			TIMEOUT_MS
		);

		// Neither the plugin nor the build's LightningCSS handles these, or the
		// plugin's feature group is ignored because the build lowers most of it.
		it.each([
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
		])(
			"bans %s",
			async (declaration) => {
				const warnings = await lintCss(rule(declaration));
				expect(warnings).toHaveLength(1);
				expect(warnings[0]).toContain("Chrome 76");
			},
			TIMEOUT_MS
		);

		// column-gap also draws a plugin report (multicolumn), so look for the ban.
		it.each(["gap: 1px", "row-gap: 1px", "column-gap: 1px"])(
			"bans %s outright",
			async (declaration) => {
				const warnings = await lintCss(rule(declaration));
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
					":where(.a, .b) {\n\tcolor: red;\n}\n"
				);
				expect(warnings).toHaveLength(1);
				expect(warnings[0]).toContain("Chrome 76");
			},
			TIMEOUT_MS
		);

		// The build lowers these (inset, logical shorthands, nesting, :is) or
		// Chrome 76 supports them.
		it.each([
			"inset: 0",
			"margin-inline: 1px",
			"padding-block: 1px",
			"border-inline: 1px solid red",
			"inline-size: 1px",
			"margin-block-start: 1px",
			"overflow: hidden",
			"float: left",
			"text-decoration: underline",
		])(
			"allows %s",
			async (declaration) => {
				expect(await lintCss(rule(declaration))).toEqual([]);
			},
			TIMEOUT_MS
		);

		it(
			"allows nesting and :is()",
			async () => {
				expect(
					await lintCss(
						".a {\n\t& .b {\n\t\tcolor: red;\n\t}\n}\n:is(.a, .b) {\n\tcolor: red;\n}\n"
					)
				).toEqual([]);
			},
			TIMEOUT_MS
		);
	});
}
