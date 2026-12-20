import { describe, expect, test } from "bun:test";

import { skeletonOf } from "./skeleton.ts";

const FILE = "apps/web/src/sample.tsx";

/** The skeleton of a source, which must exist. */
function skeletonText(source: string, file = FILE): string {
	const skeleton = skeletonOf(source, file);
	if (skeleton === undefined) throw new Error(`no skeleton for ${file}`);
	return skeleton;
}

describe("skeletonOf: function bodies", () => {
	test("a function declaration keeps its name and parameters, and loses its body", () => {
		expect(
			skeletonText(
				"export function add(a: number, b = 2) { return a + b; }\n",
				"x.ts"
			)
		).toBe("export function add(a: number, b = 2) {}\n");
	});

	test("a function expression, an async and a generator function lose their bodies", () => {
		const out = skeletonText(
			"const a = function named(x) { return x; };\nconst b = async function* (y) { yield y; };\n",
			"x.ts"
		);
		expect(out).toBe(
			"const a = function named(x) {};\nconst b = async function* (y) {};\n"
		);
	});

	test("arrows lose their bodies, block or expression, parenthesised or not", () => {
		const blocked = skeletonText(
			"const a = (x) => { throw new Error(x); };",
			"x.ts"
		);
		const plain = skeletonText("const a = (x) => x + 1;", "x.ts");
		const parenthesised = skeletonText("const a = (x) => (x + 1);", "x.ts");
		expect(blocked).toBe("const a = (x) => {};");
		expect(plain).toBe("const a = (x) => {};");
		expect(parenthesised).toBe(plain);
	});

	test("an async arrow keeps async, and an object-literal body becomes the same placeholder", () => {
		expect(skeletonText("const a = async () => ({ a: 1 });", "x.ts")).toBe(
			"const a = async () => {};"
		);
	});

	test("methods, getters, setters and constructors lose their bodies, and keep their names", () => {
		const out = skeletonText(
			`class C {
  constructor(a) { this.a = a; }
  get value() { return this.a; }
  set value(v) { this.a = v; }
  method(x) { return x; }
}
`,
			"x.ts"
		);
		expect(out).toBe(`class C {
  constructor(a) {}
  get value() {}
  set value(v) {}
  method(x) {}
}
`);
	});

	test("a function nested in a body is part of that body, and is not visited", () => {
		const out = skeletonText(
			"function outer() { const inner = () => { return 1; }; return inner; }\n",
			"x.ts"
		);
		expect(out).toBe("function outer() {}\n");
	});

	test("a function in a default parameter loses its body, and the default stays", () => {
		const out = skeletonText(
			"export function run(pick = () => 1) { return pick(); }\n",
			"x.ts"
		);
		expect(out).toBe("export function run(pick = () => {}) {}\n");
	});

	test("an overload or an abstract method has no body and keeps its text", () => {
		const out = skeletonText(
			"abstract class A { abstract f(x: string): void; }\nfunction g(x: string): void;\n",
			"x.ts"
		);
		expect(out).toBe(
			"abstract class A { abstract f(x: string): void; }\nfunction g(x: string): void;\n"
		);
	});
});

describe("skeletonOf: what stays", () => {
	test("a comment is gone, and it leaves a space so that tokens do not join", () => {
		const plain = skeletonText("const a = 1;\nconst b = 2;\n", "x.ts");
		const commented = skeletonText(
			"const a = 1;/* note */\n// another note\nconst b = 2;\n",
			"x.ts"
		);
		expect(commented).toBe("const a = 1; \n \nconst b = 2;\n");
		expect(plain).toBe("const a = 1;\nconst b = 2;\n");
	});

	test("an edit to a comment leaves the skeleton as it was", () => {
		const before = skeletonText("// one\nexport const a = 1;\n", "x.ts");
		const after = skeletonText(
			"// changed text\nexport const a = 1;\n",
			"x.ts"
		);
		expect(after).toBe(before);
	});

	test("a type edit at the top level changes the skeleton, and one inside a body does not", () => {
		const top = skeletonText(
			"export type T = string;\nexport function f() { return 1 as number; }\n",
			"x.ts"
		);
		const topChanged = skeletonText(
			"export type T = number;\nexport function f() { return 1 as number; }\n",
			"x.ts"
		);
		expect(topChanged).not.toBe(top);
		const inner = skeletonText(
			"export function f() { return 1 as number; }\n",
			"x.ts"
		);
		const innerChanged = skeletonText(
			"export function f() { return 1 as string; }\n",
			"x.ts"
		);
		expect(innerChanged).toBe(inner);
	});

	test("a changed default parameter, field initialiser, static block, decorator or top-level call changes it", () => {
		const base =
			"class C { x = 1; static { init(); } m(a = 1) {} }\nf(1);\n";
		const variants = [
			"class C { x = 2; static { init(); } m(a = 1) {} }\nf(1);\n",
			"class C { x = 1; static { other(); } m(a = 1) {} }\nf(1);\n",
			"class C { x = 1; static { init(); } m(a = 2) {} }\nf(1);\n",
			"class C { x = 1; static { init(); } m(a = 1) {} }\nf(2);\n",
		];
		const original = skeletonText(base, "x.ts");
		for (const variant of variants) {
			expect(skeletonText(variant, "x.ts")).not.toBe(original);
		}
		const decorated = skeletonText("@dec class C {}\n", "x.ts");
		expect(skeletonText("@other class C {}\n", "x.ts")).not.toBe(decorated);
	});

	test("adding or removing a function changes the skeleton", () => {
		const one = skeletonText("export const a = () => 1;\n", "x.ts");
		const none = skeletonText("export const a = 1;\n", "x.ts");
		expect(one).not.toBe(none);
	});

	test("braces inside JSX, template literals and regular expressions do not end a body early", () => {
		const source = `const view = (
  <div title="{">{"}"}</div>
);
const tag = \`\${ "}" } {\`;
const pattern = /[{}]+\\{/g;
export function render() { return view; }
`;
		const out = skeletonText(source, FILE);
		expect(out).toContain('const tag = `${ "}" } {`;');
		expect(out).toContain("const pattern = /[{}]+\\{/g;");
		expect(out).toContain("export function render() {}");
		expect(out).toContain('<div title="{">{"}"}</div>');
	});

	test("text before a function that holds non-ASCII letters is cut at the right place", () => {
		const out = skeletonText(
			'const label = "grüße é";\nexport function f() { return "ö"; }\n',
			"x.ts"
		);
		expect(out).toBe('const label = "grüße é";\nexport function f() {}\n');
	});
});

describe("skeletonOf: when it gives up", () => {
	test("a tool comment makes the file hashed whole", () => {
		expect(
			skeletonOf("/* @vite-ignore */ const a = 1;", "x.ts")
		).toBeUndefined();
		expect(
			skeletonOf("const a = /* @__PURE__ */ f();", "x.ts")
		).toBeUndefined();
		expect(
			skeletonOf("// @ts-expect-error\nconst a = 1;", "x.ts")
		).toBeUndefined();
	});

	test("a parse error makes the file hashed whole", () => {
		expect(skeletonOf("const = ;", "x.ts")).toBeUndefined();
	});

	test("a declaration file, a file of another kind, and a hoisted mock make it hashed whole", () => {
		expect(
			skeletonOf("export declare const a: number;", "x.d.ts")
		).toBeUndefined();
		expect(skeletonOf("body { color: red; }", "style.css")).toBeUndefined();
		expect(
			skeletonOf("function helper() { vi.mock('./x'); }", "helper.ts")
		).toBeUndefined();
	});
});

describe("text in a body that takes effect outside it", () => {
	test.each([
		'const f = () => import.meta.glob("./p/*.ts");',
		'function f() { vitest.mock("./a.ts"); }',
		'function f() { vi.mock("./a.ts"); }',
	])("a file with %s has no skeleton", (source) => {
		expect(skeletonOf(`${source}\n`, "a.ts")).toBeUndefined();
	});
});
