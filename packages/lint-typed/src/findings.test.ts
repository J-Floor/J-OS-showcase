import { describe, expect, test } from "bun:test";

import {
	type Diagnostic,
	diagnosticsFrom,
	type Finding,
	fileFindings,
	sortFindings,
} from "./findings.ts";

const LENGTH_BYTES = 4;
const TYPE_DIAGNOSTIC = 1;
const TYPE_ERROR = 0;
const encoder = new TextEncoder();

/** One frame as the headless binary writes it: length, type, JSON body. */
function frame(type: number, body: unknown): Uint8Array {
	const json = encoder.encode(JSON.stringify(body));
	const out = new Uint8Array(LENGTH_BYTES + 1 + json.length);
	new DataView(out.buffer).setUint32(0, json.length, true);
	out[LENGTH_BYTES] = type;
	out.set(json, LENGTH_BYTES + 1);
	return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
	const out = new Uint8Array(
		parts.reduce((sum, part) => sum + part.length, 0)
	);
	let offset = 0;
	for (const part of parts) {
		out.set(part, offset);
		offset += part.length;
	}
	return out;
}

/** A diagnostic whose range starts at the byte offset of `marker` in `text`. */
function diagnosticAt(
	text: string,
	marker: string,
	rule: string,
	file = "/repo/apps/web/src/a.ts"
): Diagnostic {
	const pos = encoder.encode(text.slice(0, text.indexOf(marker))).length;
	return {
		file_path: file,
		rule,
		range: { pos, end: pos + encoder.encode(marker).length },
		message: { description: `${rule} says no\nsecond line` },
	};
}

const NO_STDERR = "";
/** The typed rules these fixtures name. */
const TYPED: ReadonlySet<string> = new Set(["must-use-result"]);

describe("diagnosticsFrom", () => {
	test("reads each diagnostic frame's body, in order", () => {
		const body = diagnosticAt("save();", "save", "must-use-result");
		const stdout = concat([
			frame(2, { ms: 3 }),
			frame(TYPE_DIAGNOSTIC, body),
		]);
		const result = diagnosticsFrom(stdout, NO_STDERR, 0);

		expect(result.isOk() && result.value).toEqual([body]);
	});

	test("fails with the stderr tail when the binary exits non-zero", () => {
		const result = diagnosticsFrom(new Uint8Array(), "boom", 3);

		expect(result.isErr() && result.error.message).toBe(
			"tsrs-lint exited 3: boom"
		);
	});

	test("fails on a tool error frame, even beside diagnostics", () => {
		const stdout = concat([
			frame(TYPE_DIAGNOSTIC, diagnosticAt("save();", "save", "x")),
			frame(TYPE_ERROR, "could not load the program"),
		]);
		const result = diagnosticsFrom(stdout, NO_STDERR, 0);

		expect(result.isErr() && result.error.message).toBe(
			'tsrs-lint reported an error: "could not load the program"'
		);
	});

	test("fails on a diagnostic in an unknown shape", () => {
		const result = diagnosticsFrom(
			frame(TYPE_DIAGNOSTIC, { rule: "x" }),
			NO_STDERR,
			0
		);

		expect(result.isErr() && result.error.message).toBe(
			"tsrs-lint sent a diagnostic in an unknown shape"
		);
	});

	test("fails on output that is not frames", () => {
		const result = diagnosticsFrom(
			new Uint8Array([9, 0, 0, 0, 7]),
			NO_STDERR,
			0
		);

		expect(result.isErr() && result.error.message).toContain(
			"tsrs-lint output is not frames"
		);
	});
});

describe("fileFindings", () => {
	test("reports a diagnostic at its line and column", () => {
		const text = "const a = 1;\nsave();";
		const diagnostic = diagnosticAt(text, "save", "must-use-result");
		const result = fileFindings(
			"apps/web/src/a.ts",
			text,
			[diagnostic],
			TYPED
		);

		expect(result.isOk() && result.value).toEqual([
			{
				file: "apps/web/src/a.ts",
				line: 2,
				column: 1,
				rule: "must-use-result",
				message: "must-use-result says no",
			},
		]);
	});

	test("drops a diagnostic a disable comment covers", () => {
		const text =
			"// oxlint-disable-next-line must-use-result -- reason\nsave();";
		const diagnostic = diagnosticAt(text, "save", "must-use-result");
		const result = fileFindings(
			"apps/web/src/a.ts",
			text,
			[diagnostic],
			TYPED
		);

		expect(result.isOk() && result.value).toEqual([]);
	});

	test("adds a finding for a disable comment that suppresses nothing", () => {
		const text =
			"// oxlint-disable-next-line must-use-result -- reason\nsave();";
		const result = fileFindings("apps/web/src/a.ts", text, [], TYPED);

		expect(
			result.isOk() && result.value.map((finding) => finding.rule)
		).toEqual(["unused-disable-directive"]);
	});

	test("adds a finding for a line-form oxlint-disable", () => {
		const result = fileFindings(
			"apps/web/src/a.ts",
			"// oxlint-disable must-use-result\nsave();",
			[],
			TYPED
		);

		expect(
			result.isOk() && result.value.map((finding) => finding.rule)
		).toEqual(["invalid-disable-directive"]);
	});

	test("counts a multibyte character before the diagnostic as one column", () => {
		const text = "const label = 'é'; save();";
		const diagnostic = diagnosticAt(text, "save", "must-use-result");
		const result = fileFindings(
			"apps/web/src/a.ts",
			text,
			[diagnostic],
			TYPED
		);

		expect(result.isOk() && result.value[0]?.column).toBe(20);
	});
});

/** A finding at `file`, `line` and `column`, for the sort test. */
function finding(file: string, line: number, column: number): Finding {
	return { file, line, column, rule: "r", message: "m" };
}

describe("sortFindings", () => {
	test("orders by file, then line, then column", () => {
		const sorted = sortFindings([
			finding("b.ts", 1, 1),
			finding("a.ts", 2, 1),
			finding("a.ts", 1, 5),
			finding("a.ts", 1, 2),
		]).map((item) => `${item.file}:${item.line}:${item.column}`);

		expect(sorted).toEqual([
			"a.ts:1:2",
			"a.ts:1:5",
			"a.ts:2:1",
			"b.ts:1:1",
		]);
	});
});
