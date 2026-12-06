import type { Doc } from "../_generated/dataModel";

import { canHaveHost } from "./derive.ts";
import { legalEvents, stateOf } from "./lifecycle.ts";
import type { EventType, Stage, Tier } from "./lifecycleTypes.ts";

/** The roster row actions the machine decides. */
export const ROSTER_ACTIONS = ["kickOut", "upgradeToMember"] as const;
export type RosterAction = (typeof ROSTER_ACTIONS)[number];

/** Whether the board may take an action now, and why not when it may not. */
export type ActionDecision =
	| { allowed: true }
	| { allowed: false; reason: string };

const EVENT_FOR: Record<RosterAction, EventType> = {
	kickOut: "KICK_OUT",
	upgradeToMember: "PROMOTE_TO_MEMBER",
};

const NOT_ADMITTED = "Not admitted yet";
const ALREADY_MEMBER = "Already a member";
const OTHER_REASON = "Not possible from their current status";

/** Why the machine refuses an action, by the tier the person is in. */
const REFUSAL: Record<RosterAction, Partial<Record<Tier, string>>> = {
	kickOut: {
		former: "Already left or kicked out",
		prospect: NOT_ADMITTED,
		visitor: NOT_ADMITTED,
	},
	upgradeToMember: {
		former: "Access has already ended",
		member: ALREADY_MEMBER,
		core: ALREADY_MEMBER,
		board: ALREADY_MEMBER,
		admin: ALREADY_MEMBER,
		staff: "Staff are not guests",
		prospect: NOT_ADMITTED,
		visitor: NOT_ADMITTED,
	},
};

/**
 * What the board may do to this person now, straight from the machine's
 * `legalEvents`, with the reason the row shows on a refused action. The row
 * keeps every action visible; a refused one is disabled.
 */
export function rosterActions(
	person: Pick<Doc<"people">, "tier" | "stage">
): Record<RosterAction, ActionDecision> {
	const legal = legalEvents(stateOf(person));
	function decide(action: RosterAction): ActionDecision {
		return legal.includes(EVENT_FOR[action])
			? { allowed: true }
			: {
					allowed: false,
					reason: REFUSAL[action][person.tier] ?? OTHER_REASON,
				};
	}
	return Object.fromEntries(
		ROSTER_ACTIONS.map((action) => [action, decide(action)])
	) as Record<RosterAction, ActionDecision>;
}

/** The status groups the roster tabs file people under. */
export const ROSTER_GROUPS = [
	"board",
	"admin",
	"staff",
	"core",
	"member",
	"active",
	"not_onboarded",
	"expired",
	"alumni",
	"kicked_out",
	"toScore",
	"queue",
	"denied",
	"applicant",
] as const;
export type RosterGroup = (typeof ROSTER_GROUPS)[number];

function guestGroup(stage: Stage): RosterGroup {
	if (stage === "onboarding") return "not_onboarded";
	return stage === "expired" ? "expired" : "active";
}

/** A member or core person who has not finished onboarding is filed apart. */
function memberGroup(stage: Stage, tier: "member" | "core"): RosterGroup {
	return stage === "onboarding" ? "not_onboarded" : tier;
}

/** Someone who left of their own accord is alumni; everyone else who left is kicked out. */
function formerGroup(person: Pick<Doc<"people">, "formerReason">): RosterGroup {
	return person.formerReason === "left" ? "alumni" : "kicked_out";
}

/** An application's triage group: turned down, scored (in the queue) or
 *  still to score. */
function prospectGroup(
	person: Pick<Doc<"people">, "stage" | "board">
): RosterGroup {
	if (person.stage === "denied") return "denied";
	return typeof person.board?.score === "number" ? "queue" : "toScore";
}

/**
 * The group a person is filed under, from the machine's state. Someone who
 * left of their own accord is alumni, not kicked out: `MARK_LEFT` and
 * `KICK_OUT` are separate events because the difference matters.
 */
export function rosterGroup(
	person: Pick<Doc<"people">, "tier" | "stage" | "formerReason" | "board">
): RosterGroup {
	switch (person.tier) {
		case "former":
			return formerGroup(person);
		case "guest":
			return guestGroup(person.stage);
		case "board":
		case "admin":
		case "staff":
			return person.tier;
		case "prospect":
			return prospectGroup(person);
		case "visitor":
			return "applicant";
		case "member":
		case "core":
			return memberGroup(person.stage, person.tier);
	}
}

/** Every decision the backend makes for one roster row: its actions, its
 *  status group and whether the board may set its host. */
export type RowDecisions = {
	actions: Record<RosterAction, ActionDecision>;
	group: RosterGroup;
	canSetHost: boolean;
};

export function rowDecisions(
	person: Pick<Doc<"people">, "tier" | "stage" | "formerReason" | "board">
): RowDecisions {
	return {
		actions: rosterActions(person),
		group: rosterGroup(person),
		canSetHost: canHaveHost(person),
	};
}
