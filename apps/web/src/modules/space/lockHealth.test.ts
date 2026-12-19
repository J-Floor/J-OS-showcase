import type { FunctionReturnType } from "convex/server";
import { describe, expect, expectTypeOf, it } from "vitest";

import type { api } from "../../../convex/_generated/api";

import { lockHealthSummary, lockLine, type DoorHealth } from "./lockHealth.ts";

it("DoorHealth is what the door-health action returns", () => {
	expectTypeOf<DoorHealth>().toEqualTypeOf<
		FunctionReturnType<typeof api.doorHealth.doorHealth>
	>();
});

describe("lockHealthSummary", () => {
	it("reports every door online when nothing is unavailable", () => {
		const summary = lockHealthSummary({
			configured: 2,
			unavailable: [],
		});
		expect(summary.value).toBe("2/2");
		expect(summary.tone).toBe("neutral");
	});

	it("flags an offline door by name with an error tone", () => {
		const summary = lockHealthSummary({
			configured: 2,
			unavailable: [{ name: "Upstairs" }],
		});
		expect(summary.value).toBe("1/2");
		expect(summary.tone).toBe("error");
	});

	it("lists several offline doors, comma-separated", () => {
		const summary = lockHealthSummary({
			configured: 3,
			unavailable: [{ name: "Upstairs" }, { name: "Downstairs" }],
		});
		expect(summary.value).toBe("1/3");
		expect(summary.tone).toBe("error");
	});
});

describe("lockLine", () => {
	it.each([
		{
			lock: { condition: "online", battery: { low: false, percent: 91 } },
			line: { text: "Upstairs online, battery 91%", tone: "muted" },
		},
		{
			lock: { condition: "online", battery: { low: false } },
			line: { text: "Upstairs online, battery OK", tone: "muted" },
		},
		{
			lock: { condition: "online", battery: { low: true, percent: 12 } },
			line: {
				text: "Upstairs online, battery low, 12%",
				tone: "warning",
			},
		},
		{
			lock: { condition: "online", battery: { low: true } },
			line: { text: "Upstairs online, battery low", tone: "warning" },
		},
		{
			lock: { condition: "online" },
			line: { text: "Upstairs online", tone: "muted" },
		},
		{
			lock: { condition: "offline" },
			line: { text: "Upstairs offline", tone: "error" },
		},
		{
			lock: { condition: "unresponsive" },
			line: { text: "Upstairs not responding", tone: "error" },
		},
	] as const)("$line.text", ({ lock, line }) => {
		expect(lockLine({ name: "Upstairs", ...lock })).toEqual(line);
	});
});
