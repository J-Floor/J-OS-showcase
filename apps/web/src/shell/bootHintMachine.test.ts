import { expect, test } from "vitest";

import {
	type BootHintEvent,
	type BootHintState,
	transitionBootHint,
	waitOf,
} from "./bootHintMachine.ts";

const progressing = { kind: "progressing" } as const;
const stalled = { kind: "stalled" } as const;
const slow = { kind: "slow" } as const;
const offline = { kind: "offline" } as const;
const events: BootHintEvent["type"][] = [
	"progressed",
	"waited",
	"wentOffline",
	"cameOnline",
];

test.each<[BootHintState, BootHintState[]]>([
	[progressing, [progressing, stalled, offline, progressing]],
	[stalled, [progressing, slow, offline, stalled]],
	[slow, [progressing, slow, offline, slow]],
	[offline, [offline, offline, offline, progressing]],
])("%o answers every event", (state, expected) => {
	expect(events.map((type) => transitionBootHint(state, { type }))).toEqual(
		expected
	);
});

test("progress while progressing is a new state, so the wait restarts", () => {
	expect(transitionBootHint(progressing, { type: "progressed" })).not.toBe(
		progressing
	);
});

test.each<[BootHintState, number | undefined]>([
	[progressing, 2000],
	[stalled, 6000],
	[slow, undefined],
	[offline, undefined],
])("%o waits %s ms", (state, expected) => {
	expect(waitOf(state)).toBe(expected);
});
