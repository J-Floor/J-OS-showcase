import { describe, expect, it } from "vitest";

import { ALL_STATES, legalEvents } from "./lifecycle.ts";
import type { Stage, Tier } from "./lifecycleTypes.ts";
import {
	ROSTER_ACTIONS,
	rosterActions,
	rosterGroup,
} from "./rosterDecisions.ts";

const EVENT = { kickOut: "KICK_OUT", upgradeToMember: "PROMOTE_TO_MEMBER" };

describe("rosterActions", () => {
	for (const state of ALL_STATES)
		for (const action of ROSTER_ACTIONS)
			it(`${action} from ${state} follows the machine`, () => {
				const [tier, stage] = state.split(".") as [Tier, Stage];
				const decision = rosterActions({ tier, stage })[action];
				expect(decision.allowed).toBe(
					legalEvents(state).includes(EVENT[action] as "KICK_OUT")
				);
				if (!decision.allowed) expect(decision.reason).not.toBe("");
			});

	it("lets the board kick out an expired guest", () => {
		expect(
			rosterActions({ tier: "guest", stage: "expired" }).kickOut
		).toEqual({ allowed: true });
	});

	it("refuses to upgrade a former guest, with a reason", () => {
		expect(
			rosterActions({ tier: "former", stage: "active" }).upgradeToMember
		).toEqual({ allowed: false, reason: "Access has already ended" });
	});
});

describe("rosterGroup", () => {
	it.each([
		[{ tier: "former", stage: "active", formerReason: "left" }, "alumni"],
		[
			{ tier: "former", stage: "active", formerReason: "kicked" },
			"kicked_out",
		],
		[{ tier: "guest", stage: "onboarding" }, "not_onboarded"],
		[{ tier: "guest", stage: "expired" }, "expired"],
		[{ tier: "guest", stage: "active" }, "active"],
		[{ tier: "board", stage: "active" }, "board"],
		[{ tier: "admin", stage: "active" }, "admin"],
		[{ tier: "staff", stage: "active" }, "staff"],
		[{ tier: "member", stage: "onboarding" }, "not_onboarded"],
		[{ tier: "core", stage: "onboarding" }, "not_onboarded"],
		[{ tier: "core", stage: "active" }, "core"],
		[{ tier: "member", stage: "active" }, "member"],
		[{ tier: "prospect", stage: "verified" }, "toScore"],
		[{ tier: "prospect", stage: "queued", board: { score: 7 } }, "queue"],
		[{ tier: "prospect", stage: "denied", board: { score: 7 } }, "denied"],
		[{ tier: "visitor", stage: "verified" }, "applicant"],
	] as const)("%o is filed under %s", (person, group) => {
		expect(rosterGroup(person)).toBe(group);
	});
});
