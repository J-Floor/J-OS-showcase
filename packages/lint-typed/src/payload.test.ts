import { describe, expect, test } from "bun:test";

import { buildPayload } from "./payload.ts";
import type { RuleGroup } from "./types.ts";

const ROOT = "/repo";

describe("buildPayload", () => {
	test("sends absolute paths and the fixed protocol fields", () => {
		const groups: RuleGroup[] = [
			{
				files: ["apps/**/*.ts"],
				rules: { "must-use-result": "error" },
			},
		];

		expect(buildPayload(["apps/a.ts"], groups, ROOT)).toEqual({
			version: 2,
			configs: [
				{
					file_paths: ["/repo/apps/a.ts"],
					rules: [{ name: "must-use-result" }],
				},
			],
			source_overrides: null,
			report_syntactic: false,
			report_semantic: false,
		});
	});

	test("a later group overrides an earlier group's options", () => {
		const groups: RuleGroup[] = [
			{
				files: ["src/**/*.ts"],
				rules: {
					"must-use-result": ["error", { consumers: {} }],
				},
			},
			{
				files: ["src/a.ts"],
				rules: {
					"must-use-result": [
						"error",
						{ consumers: { "src/b.ts": ["x"] } },
					],
				},
			},
		];
		const configs = buildPayload(
			["src/a.ts", "src/c.ts"],
			groups,
			ROOT
		).configs;

		expect(configs).toEqual([
			{
				file_paths: ["/repo/src/a.ts"],
				rules: [
					{
						name: "must-use-result",
						options: { consumers: { "src/b.ts": ["x"] } },
					},
				],
			},
			{
				file_paths: ["/repo/src/c.ts"],
				rules: [
					{ name: "must-use-result", options: { consumers: {} } },
				],
			},
		]);
	});

	test("a rule set to off is dropped, even when an earlier group enabled it", () => {
		const groups: RuleGroup[] = [
			{
				files: ["src/**/*.ts"],
				rules: {
					"must-use-result": "error",
					"no-ignored-return": "error",
				},
			},
			{
				files: ["src/**/*.test.ts"],
				rules: { "must-use-result": "off" },
			},
		];
		const configs = buildPayload(["src/x.test.ts"], groups, ROOT).configs;

		expect(configs).toEqual([
			{
				file_paths: ["/repo/src/x.test.ts"],
				rules: [{ name: "no-ignored-return" }],
			},
		]);
	});

	test("files with the same rule list share one config entry", () => {
		const groups: RuleGroup[] = [
			{
				files: ["src/**/*.ts"],
				rules: { "no-ignored-return": "error" },
			},
			{ files: ["src/b.ts"], rules: { "other-rule": "error" } },
		];
		const configs = buildPayload(
			["src/z.ts", "src/a.ts", "src/b.ts"],
			groups,
			ROOT
		).configs;

		expect(configs).toEqual([
			{
				file_paths: ["/repo/src/a.ts", "/repo/src/z.ts"],
				rules: [{ name: "no-ignored-return" }],
			},
			{
				file_paths: ["/repo/src/b.ts"],
				rules: [{ name: "no-ignored-return" }, { name: "other-rule" }],
			},
		]);
	});

	test("omits files that end up with no rules", () => {
		const groups: RuleGroup[] = [
			{
				files: ["src/**/*.ts"],
				rules: { "must-use-result": "off" },
			},
		];

		expect(buildPayload(["src/a.ts"], groups, ROOT).configs).toEqual([]);
	});

	test("keeps every file it is given: ignore lists are applied at discovery, not here", () => {
		const groups: RuleGroup[] = [
			{
				files: ["src/**/*.ts"],
				rules: { "must-use-result": "error" },
			},
		];

		expect(buildPayload(["src/a.d.ts"], groups, ROOT).configs).toEqual([
			{
				file_paths: ["/repo/src/a.d.ts"],
				rules: [{ name: "must-use-result" }],
			},
		]);
	});

	test("skips files a group ignores", () => {
		const groups: RuleGroup[] = [
			{
				files: ["src/**/*.ts"],
				ignores: ["src/**/*.test.ts"],
				rules: { "must-use-result": "error" },
			},
		];

		expect(buildPayload(["src/a.test.ts"], groups, ROOT).configs).toEqual(
			[]
		);
	});
});
