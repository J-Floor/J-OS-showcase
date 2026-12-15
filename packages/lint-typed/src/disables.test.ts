import { describe, expect, test } from "bun:test";

import { createDisableIndex, type DisableIndex } from "./disables.ts";

const RULE = "must-use-result";
const FILE = "file.tsx";
const UNUSED = "unused-disable-directive";
const INVALID = "invalid-disable-directive";
/** The typed rules these fixtures name. `no-console` is oxlint's, not typed. */
const TYPED: ReadonlySet<string> = new Set([
	RULE,
	"no-ignored-return",
	"no-throw",
]);
/** A column no diagnostic in these tests sits before. */
const ANY_COLUMN = 1;
const LATE_COLUMN = 40;

/** The lookup for `text`. A parse failure fails the test. */
function indexOf(
	text: string,
	typed: ReadonlySet<string> = TYPED
): DisableIndex {
	const result = createDisableIndex(text, FILE, typed);
	if (result.isErr()) throw result.error;
	return result.value;
}

/** Whether `rule` is disabled at line `line`, at the start of that line. */
function disabledOn(text: string, line: number, rule: string = RULE): boolean {
	return indexOf(text).isDisabled(line, ANY_COLUMN, rule);
}

describe("isDisabled", () => {
	test("oxlint-disable-next-line covers only the next line", () => {
		const text = [
			"// oxlint-disable-next-line must-use-result",
			"save();",
			"save();",
		].join("\n");

		expect(disabledOn(text, 2)).toBe(true);
		expect(disabledOn(text, 3)).toBe(false);
	});

	test("rule names split on commas only, as in ESLint", () => {
		const listed = [
			"// oxlint-disable-next-line no-ignored-return, must-use-result",
			"save();",
		].join("\n");
		const spaced = [
			"// oxlint-disable-next-line no-ignored-return must-use-result",
			"save();",
		].join("\n");

		expect(disabledOn(listed, 2)).toBe(true);
		expect(disabledOn(spaced, 2)).toBe(false);
	});

	test("oxlint-disable-line covers its own line", () => {
		const text = "save(); // oxlint-disable-line must-use-result\nsave();";

		expect(disabledOn(text, 1)).toBe(true);
		expect(disabledOn(text, 2)).toBe(false);
	});

	test("a block disable covers the rest of the file until enabled", () => {
		const text = [
			"/* oxlint-disable must-use-result */",
			"save();",
			"/* oxlint-enable must-use-result */",
			"save();",
		].join("\n");

		expect(disabledOn(text, 1)).toBe(true);
		expect(disabledOn(text, 2)).toBe(true);
		expect(disabledOn(text, 4)).toBe(false);
	});

	test("a bare oxlint-enable ends every block disable", () => {
		const text = [
			"/* oxlint-disable must-use-result */",
			"a();",
			"/* oxlint-enable */",
			"b();",
		].join("\n");

		expect(disabledOn(text, 2)).toBe(true);
		expect(disabledOn(text, 4)).toBe(false);
	});

	test("a block disable does not reach lines before it", () => {
		const text = "save();\n/* oxlint-disable must-use-result */\nsave();";

		expect(disabledOn(text, 1)).toBe(false);
		expect(disabledOn(text, 3)).toBe(true);
	});

	test("eslint- comments are not directives; oxlint- comments naming typed rules are read", () => {
		const text = [
			"// oxlint-disable-next-line must-use-result",
			"save();",
			"/* eslint-disable */",
			"save();",
		].join("\n");

		expect(disabledOn(text, 2)).toBe(true);
		expect(disabledOn(text, 4)).toBe(false);
	});

	test("a directive for another rule does not disable this one", () => {
		const text = "// oxlint-disable-next-line no-ignored-return\nsave();";

		expect(disabledOn(text, 2)).toBe(false);
		expect(disabledOn(text, 2, "no-ignored-return")).toBe(true);
	});

	test("text after ' -- ' is the reason, not a rule", () => {
		const text =
			"// oxlint-disable-next-line no-ignored-return -- must-use-result is fine here\nsave();";

		expect(disabledOn(text, 2)).toBe(false);
	});

	test("a prefixed rule name does not match: rule names are tsrs-lint's bare names", () => {
		const text =
			"// oxlint-disable-next-line sonarjs/no-ignored-return\nsave();";

		expect(disabledOn(text, 2, "no-ignored-return")).toBe(false);
		expect(indexOf(text).problems()).toEqual([]);
	});
});

describe("directive forms", () => {
	test("a line comment oxlint-disable is a finding, not a silent no-op", () => {
		const index = indexOf("// oxlint-disable must-use-result\nsave();");

		expect(index.isDisabled(2, ANY_COLUMN, RULE)).toBe(false);
		expect(index.problems()).toEqual([
			{
				line: 1,
				column: 1,
				rule: INVALID,
				message:
					"oxlint-disable must be a block comment: write /* oxlint-disable <rules> */",
			},
		]);
	});

	test("a bare line comment oxlint-enable is oxlint's: no finding, and it does not end a block disable", () => {
		const index = indexOf(
			"/* oxlint-disable must-use-result */\n// oxlint-enable\nsave();"
		);

		expect(index.isDisabled(3, ANY_COLUMN, RULE)).toBe(true);
		expect(index.problems()).toEqual([]);
	});

	test("a bare line comment oxlint-enable closing an oxlint-owned line disable is ignored", () => {
		const index = indexOf(
			"// oxlint-disable no-console -- r\nconsole.log(1);\n// oxlint-enable\nsave();"
		);

		expect(index.problems()).toEqual([]);
	});

	test("a mixed block oxlint-enable is a form finding", () => {
		const index = indexOf(
			"/* oxlint-disable must-use-result */\n/* oxlint-enable no-console, no-throw */\nsave();"
		);

		const forms = index
			.problems()
			.filter((problem) => problem.rule === INVALID);
		expect(forms).toHaveLength(1);
		expect(forms[0]?.message).toBe(
			"name typed rules and oxlint rules in separate comments"
		);
	});

	test("a bare block oxlint-enable after an oxlint-owned disable gives no problem", () => {
		const index = indexOf(
			"/* oxlint-disable no-console -- r */\nconsole.log(1);\n/* oxlint-enable */\nsave();"
		);

		expect(index.problems()).toEqual([]);
	});

	test("oxlint-enable-next-line and oxlint-enable-line are not directives", () => {
		const text = [
			"/* oxlint-disable must-use-result */",
			"// oxlint-enable-next-line must-use-result",
			"save();",
			"// oxlint-enable-line must-use-result",
		].join("\n");

		expect(disabledOn(text, 3)).toBe(true);
		expect(disabledOn(text, 4)).toBe(true);
	});

	test("a block oxlint-disable-next-line counts from the comment's end line", () => {
		const text = [
			"/* oxlint-disable-next-line",
			"  must-use-result -- reason */",
			"save();",
		].join("\n");

		expect(disabledOn(text, 2)).toBe(false);
		expect(disabledOn(text, 3)).toBe(true);
	});

	test("a block oxlint-disable-line spanning lines applies nothing", () => {
		const text =
			"save(); /* oxlint-disable-line\n  must-use-result */\nsave();";

		expect(disabledOn(text, 1)).toBe(false);
		expect(disabledOn(text, 2)).toBe(false);
	});

	test("a multi-line block disable list names several rules", () => {
		const text = [
			"/* oxlint-disable",
			"  no-ignored-return,",
			"  must-use-result */",
			"save();",
		].join("\n");

		expect(disabledOn(text, 4)).toBe(true);
	});
});

describe("comments versus text", () => {
	test.each([
		[
			"a double-quoted string",
			'const note = "// oxlint-disable-next-line must-use-result";\nsave();',
		],
		[
			"a single-quoted string",
			"const note = '/* oxlint-disable must-use-result */';\nsave();",
		],
		[
			"a template literal",
			"const note = `// oxlint-disable-next-line must-use-result`;\nsave();",
		],
		[
			"a template literal inside an interpolation",
			"const note = `${ `x` } // oxlint-disable-next-line must-use-result`;\nsave();",
		],
		[
			"a regex literal",
			"const pattern = /\\/\\/ oxlint-disable-next-line must-use-result/;\nsave();",
		],
	])("a directive inside %s is not a comment", (_label, text) => {
		expect(disabledOn(text, 2)).toBe(false);
	});

	test("a real comment after an interpolation closes is still read", () => {
		const text =
			"const note = `${ 1 }`; // oxlint-disable-line must-use-result\nsave();";

		expect(disabledOn(text, 1)).toBe(true);
	});

	test("a JSX apostrophe does not hide the directive on the next line", () => {
		const text = [
			"const view = <p>Don't</p>;",
			"// oxlint-disable-next-line must-use-result",
			"save();",
		].join("\n");

		expect(disabledOn(text, 3)).toBe(true);
	});

	test("a line after multibyte text is still the line the comment sits on", () => {
		const text = [
			"const label = 'é';",
			"// oxlint-disable-next-line must-use-result",
			"save();",
		].join("\n");

		expect(disabledOn(text, 3)).toBe(true);
	});
});

describe("block columns", () => {
	test("a finding earlier on the same line is not suppressed", () => {
		const text = "save(); /* oxlint-disable must-use-result */ save();";

		expect(indexOf(text).isDisabled(1, ANY_COLUMN, RULE)).toBe(false);
		expect(indexOf(text).isDisabled(1, LATE_COLUMN, RULE)).toBe(true);
	});
});

describe("reason separator", () => {
	test("three dashes are not the reason separator", () => {
		const text =
			"// oxlint-disable-next-line sonarjs/x --- must-use-result\nsave();";

		expect(disabledOn(text, 2)).toBe(false);
	});
});

describe("problems", () => {
	test("a next-line disable that suppresses nothing is reported", () => {
		const index = indexOf(
			"// oxlint-disable-next-line must-use-result -- reason\nsave();"
		);
		index.isDisabled(2, ANY_COLUMN, "solid-reactivity");

		expect(index.problems()).toEqual([
			{
				line: 1,
				column: 1,
				rule: UNUSED,
				message:
					"oxlint-disable-next-line must-use-result suppresses nothing; remove it",
			},
		]);
	});

	test("a next-line disable that suppressed a diagnostic is used", () => {
		const index = indexOf(
			"// oxlint-disable-next-line must-use-result\nsave();"
		);
		index.isDisabled(2, ANY_COLUMN, RULE);

		expect(index.problems()).toEqual([]);
	});

	test("a block disable with no diagnostic inside it is reported, an enable never is", () => {
		const index = indexOf(
			"/* oxlint-disable must-use-result -- reason */\nsave();\n/* oxlint-enable */"
		);

		expect(index.problems().map((problem) => problem.message)).toEqual([
			"oxlint-disable must-use-result suppresses nothing; remove it",
		]);
	});

	test("a block disable that suppressed a diagnostic inside it is used", () => {
		const index = indexOf(
			"/* oxlint-disable must-use-result */\nsave();\n/* oxlint-enable */"
		);
		index.isDisabled(2, ANY_COLUMN, RULE);

		expect(index.problems()).toEqual([]);
	});

	test("a line disable that names a rule the lint never runs on that line is reported", () => {
		const index = indexOf(
			"save(); // oxlint-disable-line must-use-result\nsave();"
		);
		index.isDisabled(2, ANY_COLUMN, RULE);

		expect(index.problems().map((problem) => problem.line)).toEqual([1]);
	});
});

describe("ownership by rule name", () => {
	test("an oxlint- directive naming no typed rule is oxlint's: no problem, no suppression", () => {
		const index = indexOf(
			"// oxlint-disable-next-line no-console -- r\nsave();"
		);

		expect(index.isDisabled(2, ANY_COLUMN, RULE)).toBe(false);
		expect(index.problems()).toEqual([]);
	});

	test("typed and oxlint rules in one directive is a form problem", () => {
		const index = indexOf(
			"// oxlint-disable-next-line no-throw, no-console -- r\nsave();",
			new Set(["no-throw"])
		);

		expect(index.isDisabled(2, ANY_COLUMN, "no-throw")).toBe(false);
		expect(index.problems()).toEqual([
			{
				line: 1,
				column: 1,
				rule: INVALID,
				message:
					"name typed rules and oxlint rules in separate comments",
			},
		]);
	});

	test("a disable that names no rule is a form problem", () => {
		const index = indexOf("// oxlint-disable-next-line -- r\nsave();");

		expect(index.isDisabled(2, ANY_COLUMN, RULE)).toBe(false);
		expect(index.problems()).toEqual([
			{
				line: 1,
				column: 1,
				rule: INVALID,
				message: "name the rules this disables",
			},
		]);
	});
});

describe("createDisableIndex", () => {
	test("answers many lookups from one parse", () => {
		const index = indexOf(
			"// oxlint-disable-next-line must-use-result\nsave();\nsave();"
		);

		expect(index.isDisabled(2, ANY_COLUMN, RULE)).toBe(true);
		expect(index.isDisabled(3, ANY_COLUMN, RULE)).toBe(false);
	});

	test("a file without the oxlint- prefix has no directives and no problems", () => {
		const index = indexOf("save();\n// eslint-disable-next-line\nsave();");

		expect(index.isDisabled(3, ANY_COLUMN, RULE)).toBe(false);
		expect(index.problems()).toEqual([]);
	});
});
