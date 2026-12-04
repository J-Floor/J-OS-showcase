import { describe, expect, it } from "vitest";

import { chooseDate, fillTimes, normaliseTime } from "./dates.ts";

describe("chooseDate", () => {
	it("trusts the date and keeps the time when both agree", () => {
		expect(chooseDate("2026-12-03T18:30", "2026-12-03")).toEqual({
			date: "2026-12-03",
			time: "18:30",
			agreed: true,
		});
	});

	it("prefers GLiNER2 and flags the disagreement", () => {
		expect(chooseDate("2026-12-03", "2026-12-10")).toEqual({
			date: "2026-12-03",
			agreed: false,
		});
	});

	it("falls back to the LLM when GLiNER2 has nothing", () => {
		expect(chooseDate(null, "2026-12-10T19:00")).toEqual({
			date: "2026-12-10",
			time: "19:00",
			agreed: false,
		});
	});

	it("returns an unagreed empty result when neither has a date", () => {
		expect(chooseDate(null, null)).toEqual({ agreed: false });
	});
});

describe("fillTimes", () => {
	it("guesses 18:00 to 20:00 when there is no time", () => {
		expect(fillTimes("2026-12-03")).toEqual({
			date: "2026-12-03",
			startTime: "18:00",
			endTime: "20:00",
			timeGuessed: true,
		});
	});

	it("wraps the end past midnight", () => {
		expect(fillTimes("2026-12-03", "22:30")).toEqual({
			date: "2026-12-03",
			startTime: "22:30",
			endTime: "00:30",
			timeGuessed: false,
		});
	});

	it("keeps a given end time", () => {
		expect(fillTimes("2026-12-03", "19:00", "21:30")).toEqual({
			date: "2026-12-03",
			startTime: "19:00",
			endTime: "21:30",
			timeGuessed: false,
		});
	});

	it("returns only timeGuessed without a date", () => {
		expect(fillTimes()).toEqual({ timeGuessed: false });
	});
});

describe("normaliseTime", () => {
	it("normalises the accepted separators to HH:MM", () => {
		expect(normaliseTime("9.30")).toBe("09:30");
		expect(normaliseTime("9h30")).toBe("09:30");
		expect(normaliseTime("18:30")).toBe("18:30");
	});

	it("rejects text and impossible times", () => {
		expect(normaliseTime("evening")).toBeUndefined();
		expect(normaliseTime("25:00")).toBeUndefined();
		expect(normaliseTime("10:75")).toBeUndefined();
		expect(normaliseTime(null)).toBeUndefined();
	});
});
