import { describe, expect, test } from "bun:test";

import { isIgnored, selectFiles } from "./files.ts";

const ROOT = "/repo";
const FILES = [
	"apps/web/src/a.ts",
	"apps/web/src/modules/b.ts",
	"apps/tv/src/c.ts",
];

describe("isIgnored", () => {
	test("ignores a generated declaration file", () => {
		expect(isIgnored("apps/web/src/types.d.ts", [])).toBe(true);
	});

	test("ignores the design-system vite config in its demo folder", () => {
		expect(
			isIgnored("packages/design-system/demo/vite.config.ts", [])
		).toBe(true);
	});

	test("applies the package's own ignore globs", () => {
		expect(
			isIgnored("packages/design-system/src/Button.demo.tsx", [
				"packages/design-system/**/*.demo.tsx",
			])
		).toBe(true);
		expect(
			isIgnored("packages/design-system/src/Button.tsx", [
				"packages/design-system/**/*.demo.tsx",
			])
		).toBe(false);
	});
});

describe("selectFiles", () => {
	test("with no paths, selects every file", () => {
		const result = selectFiles(FILES, [], ROOT, ROOT);

		expect(result.isOk() && result.value).toEqual(FILES);
	});

	test("a directory selects the files under it", () => {
		const result = selectFiles(FILES, ["apps/web/src"], ROOT, ROOT);

		expect(result.isOk() && result.value).toEqual([
			"apps/web/src/a.ts",
			"apps/web/src/modules/b.ts",
		]);
	});

	test("a './' path, an absolute path and a trailing slash select the same files", () => {
		const relativeForm = selectFiles(FILES, ["./apps/tv/src"], ROOT, ROOT);
		const trailing = selectFiles(FILES, ["apps/tv/src/"], ROOT, ROOT);
		const absolute = selectFiles(
			FILES,
			[`${ROOT}/apps/tv/src`],
			ROOT,
			ROOT
		);

		expect(relativeForm.isOk() && relativeForm.value).toEqual([
			"apps/tv/src/c.ts",
		]);
		expect(trailing.isOk() && trailing.value).toEqual(["apps/tv/src/c.ts"]);
		expect(absolute.isOk() && absolute.value).toEqual(["apps/tv/src/c.ts"]);
	});

	test("a path relative to the working directory is read from there", () => {
		const result = selectFiles(FILES, ["./src"], ROOT, `${ROOT}/apps`);

		expect(result.isErr() && result.error).toEqual({ path: "./src" });
	});

	test("the working directory's own folder selects the files under it", () => {
		const result = selectFiles(FILES, ["."], ROOT, `${ROOT}/apps/tv`);

		expect(result.isOk() && result.value).toEqual(["apps/tv/src/c.ts"]);
	});

	test("a path that selects no file is an error that names it as typed", () => {
		const result = selectFiles(FILES, ["apps/web/src", "nope"], ROOT, ROOT);

		expect(result.isErr() && result.error).toEqual({ path: "nope" });
	});

	test("a path outside the repo selects nothing", () => {
		const result = selectFiles(FILES, ["../elsewhere"], ROOT, ROOT);

		expect(result.isErr() && result.error).toEqual({
			path: "../elsewhere",
		});
	});
});
