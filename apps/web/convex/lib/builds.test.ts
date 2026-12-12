import { describe, expect, it } from "vitest";

import {
	buildIdOf,
	buildOrNone,
	buildParts,
	DEV_BUILD,
	isOlder,
	laterCutoff,
	NO_BUILD,
	UNTRACKED_ONLY,
} from "./builds.ts";

const REAL = "2026-12-12T10:31Z.44afdff6";
const SECONDS = Date.UTC(2026, 11, 12, 10, 31, 42) / 1000;

describe("isOlder", () => {
	it.each([
		[NO_BUILD, UNTRACKED_ONLY, true],
		[NO_BUILD, "2026-12-01T00:00Z", true],
		[DEV_BUILD, "2099-01-01T00:00Z", false],
		[REAL, UNTRACKED_ONLY, false],
		[REAL, "2026-12-12T10:31Z", false],
		[REAL, "2026-12-12T10:32Z", true],
		[REAL, "2026-12-12T10:30Z", false],
	])("%s before %s is %s", (build, cutoff, expected) => {
		expect(isOlder(build, cutoff)).toBe(expected);
	});
});

describe("buildOrNone", () => {
	it.each([
		[undefined, NO_BUILD],
		["", NO_BUILD],
		["garbage", NO_BUILD],
		["2026-12-12T10:31Z.XYZ", NO_BUILD],
		[DEV_BUILD, DEV_BUILD],
		[REAL, REAL],
	])("%s counts as %s", (value, expected) => {
		expect(buildOrNone(value)).toBe(expected);
	});
});

describe("sha length in a build id", () => {
	it.each([
		["7 characters", "abcdef1", true],
		["12 characters", "abcdef123456", true],
		["6 characters", "abcdef", false],
		["13 characters", "abcdef1234567", false],
		["uppercase hex", "ABCDEF1", false],
	])("a sha of %s accepted: %s", (_length, sha, accepted) => {
		expect(buildParts(`2026-12-12T10:31Z.${sha}`) !== undefined).toBe(
			accepted
		);
	});
});

describe("buildParts", () => {
	it("splits a build id into its date, time and sha", () => {
		expect(buildParts(REAL)).toEqual({
			date: "2026-12-12",
			time: "10:31",
			sha: "44afdff6",
		});
	});

	it.each([NO_BUILD, DEV_BUILD, "garbage", "2026-12-12T10:31Z.XYZ"])(
		"is undefined for %s",
		(build) => {
			expect(buildParts(build)).toBeUndefined();
		}
	);
});

describe("buildIdOf", () => {
	it("names a commit by its UTC minute and sha", () => {
		expect(buildIdOf(SECONDS, "44afdff6")).toBe(REAL);
	});

	it("round-trips through buildParts", () => {
		const parts = buildParts(buildIdOf(SECONDS, "44afdff6"));
		expect(parts).toEqual({
			date: "2026-12-12",
			time: "10:31",
			sha: "44afdff6",
		});
	});
});

describe("laterCutoff", () => {
	it("keeps the later of two cutoffs", () => {
		expect(laterCutoff(UNTRACKED_ONLY, "2026-12-01T00:00Z")).toBe(
			"2026-12-01T00:00Z"
		);
		expect(laterCutoff("2026-12-02T00:00Z", "2026-12-01T00:00Z")).toBe(
			"2026-12-02T00:00Z"
		);
	});
});
