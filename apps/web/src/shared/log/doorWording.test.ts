import { describe, expect, it } from "vitest";

import {
	doorActionLabel,
	OUTCOME_LABEL,
} from "../../../convex/lib/activity/titles.ts";

import { doorReactionText } from "./doorWording.ts";

describe("doorWording", () => {
	it("keeps the log's short outcome words", () => {
		expect(OUTCOME_LABEL["dry-run"]).toBe("Dry run");
	});

	it("words an unlock, a lock and a failure for the timeline", () => {
		expect(doorActionLabel("unlock", "downstairs", "ok")).toBe(
			"Unlocked the Downstairs door"
		);
		expect(doorActionLabel("lock", "upstairs", "ok")).toBe(
			"Locked the Upstairs door"
		);
		expect(doorActionLabel("unlock", undefined, "failed")).toBe(
			"Tried to unlock a door — failed"
		);
	});
});

type DoorDetails = Parameters<typeof doorReactionText>[0];

function door(over: Partial<DoorDetails>): DoorDetails {
	return { type: "door", trigger: "app", lockNames: [], ...over };
}

describe("doorReactionText", () => {
	const REQUESTED_AT = new Date(2026, 9, 8, 12, 0).getTime();

	it("gives the time the door took to react, in seconds with one decimal", () => {
		expect(
			doorReactionText(
				door({
					actuation: "actuated",
					requestedAt: REQUESTED_AT,
					actuatedAt: REQUESTED_AT + 2400,
				})
			)
		).toBe("2.4s");
	});

	it("rounds to one decimal", () => {
		expect(
			doorReactionText(
				door({
					actuation: "actuated",
					requestedAt: REQUESTED_AT,
					actuatedAt: REQUESTED_AT + 1960,
				})
			)
		).toBe("2.0s");
	});

	it("reads No response when the door never reacted", () => {
		expect(
			doorReactionText(
				door({ actuation: "unconfirmed", requestedAt: REQUESTED_AT })
			)
		).toBe("No response");
	});

	it("reads Waiting… while the door is still being watched", () => {
		expect(
			doorReactionText(
				door({ actuation: "accepted", requestedAt: REQUESTED_AT })
			)
		).toBe("Waiting…");
	});

	it("is empty for a row with no attempt", () => {
		expect(doorReactionText(door({}))).toBe("");
	});
});
