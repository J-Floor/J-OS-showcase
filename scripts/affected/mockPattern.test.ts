import { describe, expect, test } from "bun:test";

import { extractDependencies } from "./graph.ts";

const MOCK_FORMS: [string, string, string][] = [
	["an import() argument", 'vi.mock(import("./x"));', "./x"],
	["a template literal without substitution", "vi.mock(`./x`);", "./x"],
	["vitest.mock", 'vitest.mock("./x");', "./x"],
	["a space before the parenthesis", 'vi.mock ("./x");', "./x"],
	["a comment before the path", 'vi.mock(/* the module */ "./x");', "./x"],
	[
		"a type argument over several lines",
		'vi.mock<\n\tProps<{ a: string }>\n>("./x");',
		"./x",
	],
	[
		"a type argument with a function type",
		'vi.mock<(a: number) => void>("./x");',
		"./x",
	],
];

describe("a vi.mock call names its module in any of its forms", () => {
	test.each(MOCK_FORMS)("%s", (_name, source, specifier) => {
		expect(extractDependencies(source, ".ts").mocks).toContain(specifier);
	});

	test("a template literal with a substitution names no literal path", () => {
		expect(
			extractDependencies("vi.mock(`./${name}`);", ".ts").mocks
		).toEqual([]);
	});
});

describe("a mocked path that holds a dollar sign", () => {
	test("in a string is a path, and a template with a substitution is not", () => {
		expect(
			extractDependencies('vi.mock("./$id.ts");', ".ts").mocks
		).toEqual(["./$id.ts"]);
		expect(
			extractDependencies("vi.mock(`./${name}.ts`);", ".ts").mocks
		).toEqual([]);
	});
});
