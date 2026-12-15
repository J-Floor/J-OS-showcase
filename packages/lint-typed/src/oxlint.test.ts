import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { findingsFromOutput, findingsFromRun, findingsOf } from "./oxlint.ts";

const TYPED = new Set(["must-use-result"]);
const FIXTURE_CONFIG = {
	rules: { "no-debugger": "error", "no-console": "error" },
};
const directories: string[] = [];

afterAll(() => {
	for (const directory of directories) {
		rmSync(directory, { recursive: true, force: true });
	}
});

/** A fresh directory holding a.ts with `source` and the fixture oxlint config. */
function fixture(source: string): string {
	const directory = mkdtempSync(join(tmpdir(), "oxlint-wrapper-"));
	directories.push(directory);
	writeFileSync(
		join(directory, ".oxlintrc.json"),
		JSON.stringify(FIXTURE_CONFIG)
	);
	writeFileSync(join(directory, "a.ts"), source);
	return directory;
}

async function linted(source: string) {
	const directory = fixture(source);
	return findingsOf(["a.ts"], directory, TYPED);
}

describe("oxlint wrapper", () => {
	test.each<{ name: string; source: string; rules: string[] }>([
		{
			name: "drops an unused directive that names only typed rules",
			source: "// oxlint-disable-next-line must-use-result -- r\nexport const a = 1;\n",
			rules: [],
		},
		{
			name: "keeps an unused directive that names an oxlint rule",
			source: "// oxlint-disable-next-line no-debugger -- r\nexport const b = 2;\n",
			rules: ["unused-disable-directive"],
		},
		{
			name: "keeps a real oxlint diagnostic with its rule",
			source: "debugger;\nexport const d = 4;\n",
			rules: ["no-debugger"],
		},
		{
			name: "drops a typed-only directive after a non-ASCII line (byte offsets)",
			source: 'export const s = "héllo→";\n// oxlint-disable-next-line must-use-result -- r\nexport const t = 5;\n',
			rules: [],
		},
	])("$name", async ({ source, rules }) => {
		const found = await linted(source);
		expect(found.isOk()).toBe(true);
		expect(found._unsafeUnwrap().map((finding) => finding.rule)).toEqual(
			rules
		);
	});

	test("prints an unknown diagnostic shape and keeps it", () => {
		const found = findingsFromOutput(
			{
				diagnostics: [
					{
						message: "something odd",
						severity: "error",
						filename: "a.ts",
						labels: [],
					},
				],
			},
			fixture(""),
			TYPED
		);
		expect(found.isOk()).toBe(true);
		const findings = found._unsafeUnwrap();
		expect(findings).toHaveLength(1);
		expect(findings[0]?.rule).toBe("unknown");
		expect(findings[0]?.message).toBe("something odd");
	});

	test("fails when the output has no diagnostics array", () => {
		expect(findingsFromOutput("not json output", ".", TYPED).isErr()).toBe(
			true
		);
	});

	test("a non-zero exit with no diagnostics is a tool error", () => {
		const found = findingsFromRun({
			exitCode: 1,
			stdout: '{"diagnostics":[]}',
			stderr: "something went wrong",
			cwd: ".",
			typed: TYPED,
		});
		expect(found.isErr()).toBe(true);
	});

	test("a clean exit with no diagnostics is clean", () => {
		const found = findingsFromRun({
			exitCode: 0,
			stdout: '{"diagnostics":[]}',
			stderr: "",
			cwd: ".",
			typed: TYPED,
		});
		expect(found._unsafeUnwrap()).toEqual([]);
	});

	test("a bad flag is a tool error", async () => {
		const found = await findingsOf(
			["--no-such-flag", "a.ts"],
			fixture(""),
			TYPED
		);
		expect(found.isErr()).toBe(true);
	});

	test("a typed-only directive above debugger; drops its unused report and keeps no finding", async () => {
		const found = await linted(
			"// oxlint-disable-next-line no-debugger, must-use-result -- r\ndebugger;\nexport const e = 6;\n"
		);
		expect(found.isOk()).toBe(true);
		expect(found._unsafeUnwrap()).toEqual([]);
	});

	test("a wholly unused mixed directive is kept", async () => {
		const found = await linted(
			"// oxlint-disable-next-line no-console, must-use-result -- r\nexport const f = 7;\n"
		);
		expect(found.isOk()).toBe(true);
		expect(found._unsafeUnwrap().map((finding) => finding.rule)).toEqual([
			"unused-disable-directive",
		]);
	});
});
