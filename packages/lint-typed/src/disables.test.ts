import { describe, expect, test } from "bun:test";

import { createDisableIndex, type DisableIndex } from "./disables.ts";

const RULE = "must-use-result";
const FILE = "file.tsx";
const UNUSED = "unused-tsgolint-directive";
const INVALID = "invalid-tsgolint-directive";
/** A column no diagnostic in these tests sits before. */
const ANY_COLUMN = 1;
const LATE_COLUMN = 40;

/** The lookup for `text`. A parse failure fails the test. */
function indexOf(text: string): DisableIndex {
	const result = createDisableIndex(text, FILE);
	if (result.isErr()) throw result.error;
	return result.value;
}

/** Whether `rule` is disabled at line `line`, at the start of that line. */
function disabledOn(text: string, line: number, rule: string = RULE): boolean {
	return indexOf(text).isDisabled(line, ANY_COLUMN, rule);
}

describe("isDisabled", () => {
	test("tsgolint-disable-next-line covers only the next line", () => {
		const text = [
			"// tsgolint-disable-next-line must-use-result",
			"save();",
			"save();",
		].join("\n");

		expect(disabledOn(text, 2)).toBe(true);
		expect(disabledOn(text, 3)).toBe(false);
	});

	test("rule names split on commas only, as in ESLint", () => {
		const listed = [
			"// tsgolint-disable-next-line no-ignored-return, must-use-result",
			"save();",
		].join("\n");
		const spaced = [
			"// tsgolint-disable-next-line no-ignored-return must-use-result",
			"save();",
		].join("\n");

		expect(disabledOn(listed, 2)).toBe(true);
		expect(disabledOn(spaced, 2)).toBe(false);
	});

	test("tsgolint-disable-line covers its own line", () => {
		const text =
			"save(); // tsgolint-disable-line must-use-result\nsave();";

		expect(disabledOn(text, 1)).toBe(true);
		expect(disabledOn(text, 2)).toBe(false);
	});

	test("a block disable covers the rest of the file until enabled", () => {
		const text = [
			"/* tsgolint-disable must-use-result */",
			"save();",
			"/* tsgolint-enable must-use-result */",
			"save();",
		].join("\n");

		expect(disabledOn(text, 1)).toBe(true);
		expect(disabledOn(text, 2)).toBe(true);
		expect(disabledOn(text, 4)).toBe(false);
	});

	test("a bare tsgolint-enable ends every block disable", () => {
		const text = [
			"/* tsgolint-disable */",
			"a();",
			"/* tsgolint-enable */",
			"b();",
		].join("\n");

		expect(disabledOn(text, 2)).toBe(true);
		expect(disabledOn(text, 4)).toBe(false);
	});

	test("a block disable does not reach lines before it", () => {
		const text = "save();\n/* tsgolint-disable must-use-result */\nsave();";

		expect(disabledOn(text, 1)).toBe(false);
		expect(disabledOn(text, 3)).toBe(true);
	});

	test("oxlint- and eslint- comments are not tsgolint directives", () => {
		const text = [
			"// oxlint-disable-next-line must-use-result",
			"save();",
			"/* eslint-disable */",
			"save();",
		].join("\n");

		expect(disabledOn(text, 2)).toBe(false);
		expect(disabledOn(text, 4)).toBe(false);
	});

	test("a directive with no rule list disables every rule", () => {
		const text = "// tsgolint-disable-next-line\nsave();";

		expect(disabledOn(text, 2)).toBe(true);
		expect(disabledOn(text, 2, "no-ignored-return")).toBe(true);
	});

	test("a directive for another rule does not disable this one", () => {
		const text = "// tsgolint-disable-next-line no-ignored-return\nsave();";

		expect(disabledOn(text, 2)).toBe(false);
		expect(disabledOn(text, 2, "no-ignored-return")).toBe(true);
	});

	test("text after ' -- ' is the reason, not a rule", () => {
		const text =
			"// tsgolint-disable-next-line no-ignored-return -- must-use-result is fine here\nsave();";

		expect(disabledOn(text, 2)).toBe(false);
	});

	test("a reason on a bare directive still disables every rule", () => {
		const text = "// tsgolint-disable-next-line -- reason only\nsave();";

		expect(disabledOn(text, 2)).toBe(true);
	});

	test("a prefixed rule name does not match: rule names are tsrs-lint's bare names", () => {
		const text =
			"// tsgolint-disable-next-line sonarjs/no-ignored-return\nsave();";

		expect(disabledOn(text, 2, "no-ignored-return")).toBe(false);
	});
});

describe("directive forms", () => {
	test("a line comment tsgolint-disable is a finding, not a silent no-op", () => {
		const index = indexOf("// tsgolint-disable\nsave();");

		expect(index.isDisabled(2, ANY_COLUMN, RULE)).toBe(false);
		expect(index.problems()).toEqual([
			{
				line: 1,
				column: 1,
				rule: INVALID,
				message:
					"tsgolint-disable must be a block comment: write /* tsgolint-disable <rules> */",
			},
		]);
	});

	test("a line comment tsgolint-enable is a finding and does not end a block disable", () => {
		const index = indexOf(
			"/* tsgolint-disable must-use-result */\n// tsgolint-enable\nsave();"
		);

		expect(index.isDisabled(3, ANY_COLUMN, RULE)).toBe(true);
		expect(index.problems().map((problem) => problem.rule)).toEqual([
			INVALID,
		]);
	});

	test("tsgolint-enable-next-line and tsgolint-enable-line are not directives", () => {
		const text = [
			"/* tsgolint-disable must-use-result */",
			"// tsgolint-enable-next-line must-use-result",
			"save();",
			"// tsgolint-enable-line must-use-result",
		].join("\n");

		expect(disabledOn(text, 3)).toBe(true);
		expect(disabledOn(text, 4)).toBe(true);
	});

	test("a block tsgolint-disable-next-line counts from the comment's end line", () => {
		const text = [
			"/* tsgolint-disable-next-line",
			"  must-use-result -- reason */",
			"save();",
		].join("\n");

		expect(disabledOn(text, 2)).toBe(false);
		expect(disabledOn(text, 3)).toBe(true);
	});

	test("a block tsgolint-disable-line spanning lines applies nothing", () => {
		const text =
			"save(); /* tsgolint-disable-line\n  must-use-result */\nsave();";

		expect(disabledOn(text, 1)).toBe(false);
		expect(disabledOn(text, 2)).toBe(false);
	});

	test("a multi-line block disable list names several rules", () => {
		const text = [
			"/* tsgolint-disable",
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
			'const note = "// tsgolint-disable-next-line must-use-result";\nsave();',
		],
		[
			"a single-quoted string",
			"const note = '/* tsgolint-disable must-use-result */';\nsave();",
		],
		[
			"a template literal",
			"const note = `// tsgolint-disable-next-line must-use-result`;\nsave();",
		],
		[
			"a template literal inside an interpolation",
			"const note = `${ `x` } // tsgolint-disable-next-line must-use-result`;\nsave();",
		],
		[
			"a regex literal",
			"const pattern = /\\/\\/ tsgolint-disable-next-line must-use-result/;\nsave();",
		],
	])("a directive inside %s is not a comment", (_label, text) => {
		expect(disabledOn(text, 2)).toBe(false);
	});

	test("a real comment after an interpolation closes is still read", () => {
		const text =
			"const note = `${ 1 }`; // tsgolint-disable-line must-use-result\nsave();";

		expect(disabledOn(text, 1)).toBe(true);
	});

	test("a JSX apostrophe does not hide the directive on the next line", () => {
		const text = [
			"const view = <p>Don't</p>;",
			"// tsgolint-disable-next-line must-use-result",
			"save();",
		].join("\n");

		expect(disabledOn(text, 3)).toBe(true);
	});

	test("a line after multibyte text is still the line the comment sits on", () => {
		const text = [
			"const label = 'é';",
			"// tsgolint-disable-next-line must-use-result",
			"save();",
		].join("\n");

		expect(disabledOn(text, 3)).toBe(true);
	});
});

describe("block columns", () => {
	test("a finding earlier on the same line is not suppressed", () => {
		const text = "save(); /* tsgolint-disable must-use-result */ save();";

		expect(indexOf(text).isDisabled(1, ANY_COLUMN, RULE)).toBe(false);
		expect(indexOf(text).isDisabled(1, LATE_COLUMN, RULE)).toBe(true);
	});
});

describe("reason separator", () => {
	test("three dashes are not the reason separator", () => {
		const text =
			"// tsgolint-disable-next-line sonarjs/x --- must-use-result\nsave();";

		expect(disabledOn(text, 2)).toBe(false);
	});
});

describe("problems", () => {
	test("a next-line disable that suppresses nothing is reported", () => {
		const index = indexOf(
			"// tsgolint-disable-next-line must-use-result -- reason\nsave();"
		);
		index.isDisabled(2, ANY_COLUMN, "solid-reactivity");

		expect(index.problems()).toEqual([
			{
				line: 1,
				column: 1,
				rule: UNUSED,
				message:
					"tsgolint-disable-next-line must-use-result suppresses nothing; remove it",
			},
		]);
	});

	test("a next-line disable that suppressed a diagnostic is used", () => {
		const index = indexOf(
			"// tsgolint-disable-next-line must-use-result\nsave();"
		);
		index.isDisabled(2, ANY_COLUMN, RULE);

		expect(index.problems()).toEqual([]);
	});

	test("a block disable with no diagnostic inside it is reported, an enable never is", () => {
		const index = indexOf(
			"/* tsgolint-disable must-use-result -- reason */\nsave();\n/* tsgolint-enable */"
		);

		expect(index.problems().map((problem) => problem.message)).toEqual([
			"tsgolint-disable must-use-result suppresses nothing; remove it",
		]);
	});

	test("a block disable that suppressed a diagnostic inside it is used", () => {
		const index = indexOf(
			"/* tsgolint-disable must-use-result */\nsave();\n/* tsgolint-enable */"
		);
		index.isDisabled(2, ANY_COLUMN, RULE);

		expect(index.problems()).toEqual([]);
	});

	test("a line disable that names a rule the lint never runs on that line is reported", () => {
		const index = indexOf(
			"save(); // tsgolint-disable-line must-use-result\nsave();"
		);
		index.isDisabled(2, ANY_COLUMN, RULE);

		expect(index.problems().map((problem) => problem.line)).toEqual([1]);
	});
});

describe("createDisableIndex", () => {
	test("answers many lookups from one parse", () => {
		const index = indexOf(
			"// tsgolint-disable-next-line must-use-result\nsave();\nsave();"
		);

		expect(index.isDisabled(2, ANY_COLUMN, RULE)).toBe(true);
		expect(index.isDisabled(3, ANY_COLUMN, RULE)).toBe(false);
	});

	test("a file without the tsgolint- prefix has no directives and no problems", () => {
		const index = indexOf("save();\n// eslint-disable-next-line\nsave();");

		expect(index.isDisabled(3, ANY_COLUMN, RULE)).toBe(false);
		expect(index.problems()).toEqual([]);
	});
});
