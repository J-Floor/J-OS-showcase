import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { CODE_WORDS, scanSource } from "./passedScan.ts";

const REPOSITORY_ROOT = path.resolve(import.meta.dir, "../..");
/** Directories that hold no source of the repository: dependencies, output and other checkouts. */
const SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set([
	".claude",
	".git",
	".spindle",
	".superpowers",
	".turbo",
	"coverage",
	"dist",
	"node_modules",
]);

/** The `.ts` and `.tsx` files under a directory of the repository, relative to the root, declarations left out. */
function repositoryCodeFiles(directory: string): string[] {
	const files: string[] = [];
	const entries = readdirSync(path.join(REPOSITORY_ROOT, directory), {
		withFileTypes: true,
	});
	for (const entry of entries) {
		if (SKIPPED_DIRECTORIES.has(entry.name)) continue;
		const relative =
			directory === "" ? entry.name : `${directory}/${entry.name}`;
		if (entry.isDirectory()) {
			files.push(...repositoryCodeFiles(relative));
		} else if (
			/\.tsx?$/.test(entry.name) &&
			!entry.name.endsWith(".d.ts")
		) {
			files.push(relative);
		}
	}
	return files;
}
const WHOLE_ENVIRONMENT = "reads the whole environment";
const GLOB = "./data/*.json";
const AFTER = `\nexport const found = import.meta.glob("${GLOB}");\n`;

describe("the scan reads code as Bun parses it", () => {
	test.each([
		[
			"a regular expression with a backtick after a parenthesis",
			"if (s) /`/.test(s);",
		],
		[
			"a closing JSX tag with slashes in its text",
			"export const x = <p>/{y}/</p>;",
		],
		["a division after a property read", "export const r = o.in / 2;"],
		[
			"a division after a non-null assertion",
			"export const r = a! / 2 / 3;",
		],
		["a backtick in JSX text", "export const x = <p>a`b</p>;"],
		[
			"a double slash in JSX text",
			"export const x = <p>image/* and more</p>;",
		],
		[
			"a comment after a web address, holding a backtick",
			'export const u = "https://example.com"; // `',
		],
		[
			"an apostrophe in JSX text before a template over lines",
			"export const x = <p>it's</p>;\nexport const t = `a\nb`;",
		],
	])("a glob after %s is found", (_name, before) => {
		const scan = scanSource(`${before}${AFTER}`, "probe.tsx");
		expect(scan.globPatterns).toContain(GLOB);
	});

	test("a whole-environment read in a dead branch is found whatever NODE_ENV is", () => {
		const scan = scanSource(
			'if (process.env.NODE_ENV === "production") {\n\tconst all = process.env;\n\tconsole.log(all);\n}\n',
			"probe.ts"
		);
		expect(scan.hazards).toContain(WHOLE_ENVIRONMENT);
		expect(scan.environmentNames).toContain("NODE_ENV");
	});

	test("a slash after a closing brace is read by the parser, and hides nothing", () => {
		const scan = scanSource(
			`export function f() {}\n/x/.test("y");${AFTER}`,
			"probe.ts"
		);
		expect(scan.hazards).toEqual([]);
		expect(scan.globPatterns).toContain(GLOB);
	});

	test("code the parser cannot read is a hazard", () => {
		const scan = scanSource(
			"export const = ;\nconst p = process.env;\n",
			"probe.ts"
		);
		expect(scan.hazards.length).toBeGreaterThan(0);
	});

	test("a declaration file is not parsed and is no hazard", () => {
		const scan = scanSource(
			"export declare const x: string;\n",
			"types.d.ts"
		);
		expect(scan.hazards).toEqual([]);
	});

	test("code after a web address in JSX text is code", () => {
		const scan = scanSource(
			"const a = <p>https://example.com {process.env}</p>;",
			"probe.tsx"
		);
		expect(scan.hazards).toContain(WHOLE_ENVIRONMENT);
	});

	test("a comment that names a whole-environment read is not a read", () => {
		const scan = scanSource(
			"// process.env\nexport const a = 1;\n",
			"probe.ts"
		);
		expect(scan.hazards).not.toContain(WHOLE_ENVIRONMENT);
	});
});

describe("the word filter skips only files whose code cannot hold a hazard", () => {
	test("every code file without a check word parses, and its code keeps no check word", () => {
		const files = repositoryCodeFiles("");
		const failures: string[] = [];
		for (const file of files) {
			const source = readFileSync(
				path.join(REPOSITORY_ROOT, file),
				"utf8"
			);
			if (CODE_WORDS.test(source)) continue;
			const loader = file.endsWith(".tsx") ? "tsx" : "ts";
			try {
				const code = new Bun.Transpiler({
					loader,
					define: { "process.env.NODE_ENV": "process.env.NODE_ENV" },
				}).transformSync(source);
				if (CODE_WORDS.test(code))
					failures.push(`${file}: code holds a check word`);
			} catch (error) {
				failures.push(`${file}: ${String(error).slice(0, 120)}`);
			}
		}
		expect(failures).toEqual([]);
	});
});

describe("an environment read behind a cast or an assertion gives its name", () => {
	test.each([
		"(process.env as Record<string, string>).FOO_X",
		"process.env!.FOO_X",
	])("%s", (read) => {
		expect(
			scanSource(`export const a = ${read};\n`, "a.ts").environmentNames
		).toContain("FOO_X");
	});
});

describe("an import of a path that is put together", () => {
	test.each([
		"import(name)",
		"import(`./${name}.ts`)",
		'import("./" + name)',
	])("%s is a hazard", (call) => {
		const source = `export const load = (name: string) => ${call};\n`;
		expect(scanSource(source, "a.ts").hazards).toContain(
			"imports a path that is put together"
		);
	});

	test("an import of a literal path is not", () => {
		const source = 'export const load = () => import("./page.ts");\n';
		expect(scanSource(source, "a.ts").hazards).toEqual([]);
	});
});
