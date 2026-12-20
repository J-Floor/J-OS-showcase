import { describe, expect, it } from "vitest";

import { mayAnswerOffline, OFFLINE_READ_MAX_AGE_MS } from "./offlineAnswer.ts";

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const READ_AT = NOW - 10 * MINUTE;

describe("mayAnswerOffline", () => {
	const offline = {
		condition: "offline" as const,
		readAt: READ_AT,
		lastPosition: null,
	};

	it("answers offline for a lock the poll read offline, with no later reading", () => {
		expect(mayAnswerOffline(offline, NOW)).toBe(true);
	});

	it("needs the stored condition to be offline", () => {
		for (const condition of ["working", "notResponding"] as const)
			expect(mayAnswerOffline({ ...offline, condition }, NOW)).toBe(
				false
			);
	});

	it("needs a stored read", () => {
		expect(mayAnswerOffline({ ...offline, readAt: undefined }, NOW)).toBe(
			false
		);
	});

	it.each([
		["one millisecond under the limit", OFFLINE_READ_MAX_AGE_MS - 1, true],
		["exactly at the limit", OFFLINE_READ_MAX_AGE_MS, false],
		["well past the limit", OFFLINE_READ_MAX_AGE_MS + MINUTE, false],
	])("a read %s is answered as its age says", (_label, age, expected) => {
		expect(mayAnswerOffline({ ...offline, readAt: NOW - age }, NOW)).toBe(
			expected
		);
	});

	it("refuses when the clock went back past the read", () => {
		expect(
			mayAnswerOffline({ ...offline, readAt: NOW + MINUTE }, NOW)
		).toBe(false);
	});

	it.each(["locked", "unlocked", "unknown", "unlocking"] as const)(
		"refuses when a newer reading says %s",
		(position) => {
			expect(
				mayAnswerOffline(
					{
						...offline,
						lastPosition: { position, checkedAt: READ_AT + 1 },
					},
					NOW
				)
			).toBe(false);
		}
	);

	it("answers offline when the newer reading is offline too", () => {
		expect(
			mayAnswerOffline(
				{
					...offline,
					lastPosition: {
						position: "offline",
						checkedAt: READ_AT + 1,
					},
				},
				NOW
			)
		).toBe(true);
	});

	it.each([
		["the poll said working", "working", READ_AT],
		["the poll said not responding", "notResponding", READ_AT],
		["the poll never read the lock", "working", undefined],
	] as const)(
		"a newer offline reading answers offline when %s",
		(_label, condition, readAt) => {
			expect(
				mayAnswerOffline(
					{
						condition,
						readAt,
						lastPosition: {
							position: "offline",
							checkedAt: NOW - MINUTE,
						},
					},
					NOW
				)
			).toBe(true);
		}
	);

	it.each([
		["just under the limit", NOW - OFFLINE_READ_MAX_AGE_MS + 1, true],
		["at the limit", NOW - OFFLINE_READ_MAX_AGE_MS, false],
		["after now, so the clock went back", NOW + MINUTE, false],
	])("a newest offline reading checked %s", (_label, checkedAt, expected) => {
		expect(
			mayAnswerOffline(
				{
					condition: "working",
					readAt: undefined,
					lastPosition: { position: "offline", checkedAt },
				},
				NOW
			)
		).toBe(expected);
	});

	it("an offline reading older than a poll that said working does not count", () => {
		expect(
			mayAnswerOffline(
				{
					condition: "working",
					readAt: READ_AT,
					lastPosition: {
						position: "offline",
						checkedAt: READ_AT - 1,
					},
				},
				NOW
			)
		).toBe(false);
	});

	it("ignores a reading older than the stored read", () => {
		expect(
			mayAnswerOffline(
				{
					...offline,
					lastPosition: {
						position: "locked",
						checkedAt: READ_AT - 1,
					},
				},
				NOW
			)
		).toBe(true);
	});
});
