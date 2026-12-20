// @vitest-environment happy-dom
import { expect, test } from "vitest";

import { type SlotState } from "./doorSlotMachine.ts";
import { warningLockOnly, warningShown } from "./doorView.ts";

/** Every state kind, one sample each: a kind added to `SlotState` fails to
 *  compile here until it has a row. */
const SAMPLE_STATE: Record<SlotState["kind"], SlotState> = {
	pending: { kind: "pending" },
	idle: { kind: "idle", offer: "unlock" },
	notice: { kind: "notice", notice: "offline" },
	inMotion: { kind: "inMotion", action: "unlock" },
	sending: { kind: "sending", action: "unlock" },
	waking: { kind: "waking", action: "unlock" },
	running: { kind: "running", action: "unlock", durationMs: 5000 },
	open: { kind: "open", durationMs: 5000, remainingMs: 4000 },
	settling: { kind: "settling", next: "lock" },
	result: {
		kind: "result",
		action: "unlock",
		tone: "error",
		text: "Couldn't open the door.",
		link: null,
		sticky: false,
		lockOffline: false,
	},
};

/** Whether the warning shows in each state kind: never while the bolt is
 *  unread or the offline and no-provider banner holds the slot. */
const WARNING_SHOWN: Record<SlotState["kind"], boolean> = {
	pending: false,
	idle: true,
	notice: false,
	inMotion: true,
	sending: true,
	waking: true,
	running: true,
	open: true,
	settling: true,
	result: true,
};

test.each(Object.keys(SAMPLE_STATE) as SlotState["kind"][])(
	"the warning's place by state kind: %s",
	(kind) => {
		expect(warningShown(SAMPLE_STATE[kind])).toBe(WARNING_SHOWN[kind]);
	}
);

test("the warning reads 'Try locking' when Lock is the one offer or the action under way", () => {
	expect(warningLockOnly({ kind: "idle", offer: "lock" })).toBe(true);
	expect(warningLockOnly({ kind: "idle", offer: "unlock" })).toBe(false);
	expect(warningLockOnly({ kind: "idle", offer: "both" })).toBe(false);
	expect(warningLockOnly({ kind: "sending", action: "lock" })).toBe(true);
	expect(warningLockOnly({ kind: "settling", next: "lock" })).toBe(true);
	expect(warningLockOnly({ kind: "sending", action: "unlock" })).toBe(false);
});

test("a result of a press refused as offline hides the warning, any other result shows it", () => {
	const result = SAMPLE_STATE.result;
	if (result.kind !== "result") throw new Error("no result sample");
	expect(warningShown({ ...result, lockOffline: true })).toBe(false);
	expect(warningShown({ ...result, lockOffline: false })).toBe(true);
});
