import { describe, expect, test } from "bun:test";

import { renderSummary } from "./turbo-summary.ts";

describe("renderSummary", () => {
	test("lists tasks slowest first with their cache state", () => {
		const table = renderSummary({
			tasks: [
				{
					taskId: "@j-os/tv:build",
					cache: { status: "MISS" },
					execution: { startTime: 1000, endTime: 3500 },
				},
				{
					taskId: "@j-os/web:typecheck",
					cache: { status: "HIT" },
					execution: { startTime: 1000, endTime: 61_000 },
				},
			],
		});
		expect(table).toBe(
			[
				"| task | cache | seconds |",
				"| --- | --- | --- |",
				"| @j-os/web:typecheck | HIT | 60.0 |",
				"| @j-os/tv:build | MISS | 2.5 |",
			].join("\n")
		);
	});

	test("shows a dash for a task with no execution and sorts it last", () => {
		const table = renderSummary({
			tasks: [
				{ taskId: "@j-os/docs:build", cache: { status: "HIT" } },
				{
					taskId: "@j-os/tv:build",
					cache: { status: "MISS" },
					execution: { startTime: 1000, endTime: 3500 },
				},
			],
		});
		expect(table).toBe(
			[
				"| task | cache | seconds |",
				"| --- | --- | --- |",
				"| @j-os/tv:build | MISS | 2.5 |",
				"| @j-os/docs:build | HIT | - |",
			].join("\n")
		);
	});
});
