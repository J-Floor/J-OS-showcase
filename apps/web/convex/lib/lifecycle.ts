/* oxlint-disable max-lines -- the rule table is one cohesive module: its rules and the machine that dispatches them read together */
import { refusingMachine } from "@j-os/machine";
import { err, ok, type Result } from "neverthrow";

import type { Doc } from "../_generated/dataModel";

import { compliance, isWindowOpen } from "./derive.ts";
import type { PeopleError } from "./errors/people.ts";
import {
	type Effect,
	type EventType,
	type Facts,
	type LifecycleEvent,
	type StateId,
	type Tier,
} from "./lifecycleTypes.ts";
import {
	firstIncompleteSelfStepId,
	type OnboardingStepId,
} from "./onboardingSteps.ts";
import { isBoardLevel, isCommunityTier } from "./roles.ts";

export type Rule<Type extends EventType = EventType> = {
	/** Target state, or a function of the event + facts for dynamic targets. */
	to:
		| StateId
		| ((
				event: Extract<LifecycleEvent, { type: Type }>,
				facts: Facts
		  ) => StateId);
	/** Pure predicate over pre-loaded facts. A false guard means "illegal". */
	guard?: (facts: Facts, event: LifecycleEvent) => boolean;
	effects?: (
		event: Extract<LifecycleEvent, { type: Type }>,
		facts: Facts
	) => Effect[];
};

/** One state's rules, each typed by the event it answers. */
type Ruleset = { [Type in EventType]?: Rule<Type> };

/** Active needs the right agreement, and either the onboarding steps or a
 *  past activation (legacy imports never did the steps). */
export function canActivate(facts: Facts): boolean {
	return facts.complianceMet && (facts.selfStepsComplete || facts.everActive);
}

/**
 * The guard facts for one row, with compliance and the step list read against
 * `targetTier` (see `loadFacts` for why an event may retarget them). Pure, so
 * the machine and the invariant check cannot compute them differently.
 */
export function factsFor(
	person: Doc<"people">,
	signatureVariants: string[],
	targetTier: Tier,
	now: number
): Facts {
	return {
		verified: person.verifiedAt !== undefined,
		complianceMet:
			compliance({ ...person, tier: targetTier }, signatureVariants) ===
			"met",
		selfStepsComplete:
			firstIncompleteSelfStepId(
				targetTier,
				person.onboarding?.steps ?? {}
			) === null,
		everActive: person.activatedAt !== undefined,
		windowOpen: isWindowOpen(person, now),
		...(person.formerOf !== undefined && { formerOf: person.formerOf }),
	};
}

/**
 * Landing in onboarding for want of the target tier's agreement re-opens the
 * document step. Without it, someone who ticked that step under another
 * agreement (a guest made a member, a board member demoted, an expired guest
 * re-applying and approved as a member) has every step
 * done and nothing left to sign: the "Almost there" dead end.
 */
function agreementEffects(facts: Facts): Effect[] {
	return facts.complianceMet
		? []
		: [{ type: "RESET_STEP", step: "document" }];
}

/** `onboarding` with one self step un-ticked; everything else is kept. */
export function onboardingWithoutStep(
	onboarding: Doc<"people">["onboarding"],
	step: OnboardingStepId
): NonNullable<Doc<"people">["onboarding"]> {
	const steps = Object.fromEntries(
		Object.entries(onboarding?.steps ?? {}).filter(([id]) => id !== step)
	);
	return { ...(onboarding ?? { steps: {} }), steps };
}

/** The machine state a row is in. */
export function stateOf(
	person: Pick<Doc<"people">, "tier" | "stage">
): StateId {
	return `${person.tier}.${person.stage}`;
}

/** An `active` state of a membership tier. `former.active` is not one:
 *  leaving is not activating. Nor is `staff.active`: staff never onboard, so
 *  counting it would let a staff person made a member skip the steps. */
export function isMembershipActive(state: StateId): boolean {
	const [tier, stage] = state.split(".");
	return stage === "active" && isCommunityTier(tier);
}

function windowEffects(
	event: Extract<LifecycleEvent, { type: "APPROVE_GUEST" | "EXTEND_WINDOW" }>
): Effect[] {
	const { until } = event;
	return [
		{ type: "SET_WINDOW", ...(until !== undefined && { until }) },
		// No date means the window never closes, so there is nothing to schedule.
		// Scheduling `runAt(undefined)` would be an error, and scheduling for
		// `now` would expire the guest the instant they were approved.
		...(until === undefined
			? []
			: [{ type: "SCHEDULE_WINDOW_EXPIRY" as const, at: until }]),
		{ type: "RECONCILE_DOOR" },
	];
}

const LEAVE: Ruleset = {
	KICK_OUT: {
		to: "former.active",
		effects: () => [
			{ type: "SET_FORMER", reason: "kicked" },
			{ type: "RECONCILE_DOOR" },
		],
	},
	MARK_LEFT: {
		to: "former.active",
		effects: () => [
			{ type: "SET_FORMER", reason: "left" },
			{ type: "RECONCILE_DOOR" },
		],
	},
};

/**
 * The stage a move into `tier` lands in, by the activation guard over the
 * facts (`loadFacts` says which events read them against the target tier).
 * It only picks the state: someone new has no agreement and no steps, so
 * lands in onboarding; someone coming back with the tier's agreement on file
 * and their steps (or a past activation) goes straight to active. Re-opening
 * the document step when the agreement is missing is `agreementEffects`' job.
 *
 * `board`, `admin` and `staff` always land in `.active`: `agreementVariantFor`
 * returns null for all three and `requiredSelfStepIds` returns `[]`, so the
 * guard is vacuous there, and `.onboarding` would be a state they could never
 * leave, because `ONBOARDING_PROGRESSED` is not an edge from board, admin or
 * staff.
 */
function activeIfReady(
	tier: NonNullable<Facts["formerOf"]>
): (event: LifecycleEvent, facts: Facts) => StateId {
	return isBoardLevel(tier) || tier === "staff"
		? () => `${tier}.active`
		: (_event, facts) =>
				canActivate(facts) ? `${tier}.active` : `${tier}.onboarding`;
}

/**
 * A window is a guest's grant. Leaving the guest tier for another drops it:
 * `entitled` checks the window for every tier, so a kept end date would lock
 * out a member or board member once it passed. Leaving for `former` needs no
 * wrapper, `SET_FORMER` already clears it.
 */
function droppingWindow<Type extends EventType>(rule: Rule<Type>): Rule<Type> {
	return {
		...rule,
		effects: (event, facts) => [
			...(rule.effects?.(event, facts) ?? []),
			{ type: "CLEAR_WINDOW" },
		],
	};
}

/**
 * Every role move, in both directions, legal from every state: `people.addDirect`
 * and the Notion import both need it, neither may patch a role field directly
 * (D3), and without a downward edge `board.active` has no non-destructive exit
 * at all — a mis-set role would be repairable only by kicking the person out.
 *
 * The target stage is NOT unconditionally `.active`. `board`, `admin` and
 * `staff` land in `.active` (see `activeIfReady`); `member` and `core` go
 * through `canActivate`, the same guard `RE_ADMIT` uses.
 *
 * A board member has never needed an agreement — board tier has no variant — so
 * demoting one straight to `member.active` would put a member with no agreement
 * on file back in the roster, which is precisely the observed failure this spec
 * exists to kill. `loadFacts` computes `complianceMet` and `selfStepsComplete`
 * against the event's TARGET tier for exactly this reason.
 */
const SET_ROLE: Rule<"SET_ROLE"> = {
	to: (event, facts) => activeIfReady(event.tier)(event, facts),
	effects: (_event, facts) => [
		...agreementEffects(facts),
		{ type: "RECONCILE_DOOR" },
	],
};

/** A role move out of a guest state also drops the guest window. */
const SET_ROLE_FROM_GUEST = droppingWindow(SET_ROLE);

/**
 * Onboarding/active shared rules for a tier that can hold members.
 * `ONBOARDING_PROGRESSED` is the one transition that turns access ON — it must
 * reconcile the door, unlike states where access does not change.
 */
function tierRules(tier: "guest" | "member" | "core"): Ruleset {
	return {
		ONBOARDING_PROGRESSED: {
			to: `${tier}.active`,
			guard: canActivate,
			effects: () => [{ type: "RECONCILE_DOOR" }],
		},
		...LEAVE,
		SET_ROLE: tier === "guest" ? SET_ROLE_FROM_GUEST : SET_ROLE,
	};
}

const APPROVE: Ruleset = {
	APPROVE_GUEST: {
		to: activeIfReady("guest"),
		guard: (facts) => facts.verified,
		effects: (event, facts) => {
			const { hostedById } = event;
			const hostEffects: Effect[] =
				hostedById === undefined
					? []
					: [{ type: "SET_HOST", hostedById }];
			return [
				...agreementEffects(facts),
				...windowEffects(event),
				{ type: "EMAIL", template: "approval" },
				...hostEffects,
			];
		},
	},
	// A member holds no guest window, and a prospect may still carry one
	// (seeded or imported rows). Not `droppingWindow`: this edge leaves the
	// prospect tier, not the guest tier.
	APPROVE_MEMBER: {
		to: activeIfReady("member"),
		guard: (facts) => facts.verified,
		effects: (_event, facts) => [
			...agreementEffects(facts),
			{ type: "EMAIL", template: "approval" },
			{ type: "RECONCILE_DOOR" },
			{ type: "CLEAR_WINDOW" },
		],
	},
	DENY: {
		to: "prospect.denied",
		effects: () => [
			{ type: "SET_DENIED_AT" },
			{ type: "EMAIL", template: "rejection" },
		],
	},
};

const PROMOTE_TO_MEMBER: Rule<"PROMOTE_TO_MEMBER"> = droppingWindow({
	to: "member.onboarding",
	effects: () => [
		{ type: "RESET_STEP", step: "document" },
		{ type: "EMAIL", template: "memberUpgrade" },
	],
});

const PROMOTE_TO_BOARD: Rule<"PROMOTE_TO_BOARD"> = {
	to: "board.active",
	effects: () => [{ type: "RECONCILE_DOOR" }],
};

const REAPPLY: Rule<"REAPPLY"> = {
	to: "prospect.unverified",
	effects: () => [{ type: "RESET_SCORE" }, { type: "RECONCILE_DOOR" }],
};

// Door-less REAPPLY: same self-serve reset as prospect.unverified, no
// RECONCILE_DOOR because these states hold no keys. Shared by three states.
const REAPPLY_NO_DOOR: Rule<"REAPPLY"> = {
	to: "prospect.unverified",
	effects: () => [{ type: "RESET_SCORE" }],
};

const EXPIRE: Rule<"WINDOW_EXPIRED"> = {
	to: "guest.expired",
	guard: (facts) => !facts.windowOpen,
	effects: () => [{ type: "RECONCILE_DOOR" }],
};

/**
 * The machine's rules, by state and event. An event a state does not list is
 * illegal there. `Partial`, because `StateId` is every tier with every stage
 * and only some of those are states: a lookup by `StateId` can find nothing.
 */
export const TABLE: Partial<Record<StateId, Ruleset>> = {
	"prospect.unverified": {
		VERIFY_EMAIL: {
			to: "prospect.verified",
			effects: () => [
				{ type: "EMAIL", template: "applicationReceived" },
				{ type: "NOTIFY_BOARD" },
			],
		},
		// The edit-before-confirm path: a second submission for an email that is
		// still unverified reuses the row rather than duplicating it.
		REAPPLY: REAPPLY_NO_DOOR,
		// DELIBERATELY no DENY here, though the spec's "Prospect.* -> Prospect.Denied"
		// reads as if there should be. An unverified prospect is invisible to the
		// board (`applications.list` filters on `verifiedAt != null`), so nobody
		// can deny one, and the purge cron deletes them at token expiry. Adding the
		// edge would create a `prospect.denied` row nobody asked for and a
		// `deniedAt` that blocks a genuine re-application for six months.
		IMPORT: {
			to: (event) => {
				const { tier, hasSignature } = event;
				return hasSignature ? `${tier}.active` : `${tier}.onboarding`;
			},
			// An imported member/guest is entitled the moment they land, so the
			// lock has to be told. Without this the door only opens after the
			// nightly reconciler — an imported person cannot get in on day one.
			effects: () => [{ type: "RECONCILE_DOOR" }],
		},
		SET_ROLE,
	},
	"prospect.verified": {
		SET_SCORE: { to: "prospect.queued" },
		...APPROVE,
		SET_ROLE,
	},
	"prospect.queued": {
		SET_SCORE: { to: "prospect.queued" },
		...APPROVE,
		SET_ROLE,
	},
	"prospect.denied": {
		REAPPLY,
		UNDENY: {
			to: "prospect.queued",
			effects: () => [{ type: "CLEAR_DENIED_AT" }],
		},
		SET_ROLE,
	},
	"guest.onboarding": {
		...tierRules("guest"),
		PROMOTE_TO_MEMBER,
		EXTEND_WINDOW: { to: "guest.onboarding", effects: windowEffects },
		WINDOW_EXPIRED: EXPIRE,
	},
	"guest.active": {
		...tierRules("guest"),
		PROMOTE_TO_MEMBER,
		EXTEND_WINDOW: { to: "guest.active", effects: windowEffects },
		WINDOW_EXPIRED: EXPIRE,
	},
	"guest.expired": {
		...LEAVE,
		SET_ROLE: SET_ROLE_FROM_GUEST,
		PROMOTE_TO_MEMBER,
		// A guest who expired while still in `guest.onboarding` — agreement
		// unsigned, steps incomplete — must not be waved straight into
		// `guest.active`; the target follows the same `canActivate` policy as
		// `SET_ROLE` and `RE_ADMIT`.
		EXTEND_WINDOW: {
			to: activeIfReady("guest"),
			effects: (event, facts) => [
				...agreementEffects(facts),
				...windowEffects(event),
			],
		},
		REAPPLY: droppingWindow(REAPPLY),
	},
	"member.onboarding": tierRules("member"),
	"member.active": {
		...tierRules("member"),
		// Same compliance policy as SET_ROLE{core} and RE_ADMIT{formerOf:"core"}:
		// a member with no core-variant agreement on file must not land in
		// `core.active` unconditionally. Door differs between member and core,
		// so it must be reconciled either way.
		GRANT_CORE: {
			to: activeIfReady("core"),
			effects: (_event, facts) => [
				...agreementEffects(facts),
				{ type: "RECONCILE_DOOR" },
			],
		},
		PROMOTE_TO_BOARD,
	},
	"core.onboarding": tierRules("core"),
	"core.active": {
		...tierRules("core"),
		REVOKE_CORE: {
			to: activeIfReady("member"),
			effects: (_event, facts) => [
				...agreementEffects(facts),
				{ type: "RECONCILE_DOOR" },
			],
		},
		PROMOTE_TO_BOARD,
	},
	// SET_ROLE is the non-destructive exit from both: it carries the target
	// tier, so board -> member, board -> admin, admin -> core and so on all
	// travel this one edge. Without it the only way out of board.active is
	// KICK_OUT or MARK_LEFT, i.e. you cannot correct a mis-set role without
	// archiving the person first.
	"board.active": { ...LEAVE, SET_ROLE },
	"admin.active": { ...LEAVE, SET_ROLE },
	"staff.active": { ...LEAVE, SET_ROLE },
	"former.active": {
		RE_ADMIT: {
			to: (event, facts) =>
				activeIfReady(facts.formerOf ?? "member")(event, facts),
			effects: (_event, facts) => [
				...agreementEffects(facts),
				{ type: "RECONCILE_DOOR" },
			],
		},
		REAPPLY,
		SET_ROLE,
	},
	// Visitor confirm is a field patch, not VERIFY_EMAIL — that event emails
	// the board, and a Wi-Fi sign-up is not an application. REAPPLY is the
	// only machine edge: same RESET_SCORE self-serve as prospect.unverified,
	// without RECONCILE_DOOR (visitors hold no keys).
	"visitor.unverified": {
		REAPPLY: REAPPLY_NO_DOOR,
	},
	"visitor.verified": {
		REAPPLY: REAPPLY_NO_DOOR,
	},
};

export const ALL_STATES: StateId[] = [
	"prospect.unverified",
	"prospect.verified",
	"prospect.queued",
	"prospect.denied",
	"guest.onboarding",
	"guest.active",
	"guest.expired",
	"member.onboarding",
	"member.active",
	"core.onboarding",
	"core.active",
	"board.active",
	"admin.active",
	"staff.active",
	"former.active",
	"visitor.unverified",
	"visitor.verified",
];

/**
 * Compile-time proof that `ALL_EVENTS` lists every `EventType`. The second
 * intersection member resolves to `never` — making the call itself a type
 * error — as soon as an event exists in the union but not in the array.
 */
function allEvents<const Value extends readonly EventType[]>(
	events: Value &
		(Exclude<EventType, Value[number]> extends never ? unknown : never)
): Value {
	return events;
}

export const ALL_EVENTS = allEvents([
	"VERIFY_EMAIL",
	"SET_SCORE",
	"APPROVE_GUEST",
	"APPROVE_MEMBER",
	"DENY",
	"UNDENY",
	"ONBOARDING_PROGRESSED",
	"PROMOTE_TO_MEMBER",
	"PROMOTE_TO_BOARD",
	"SET_ROLE",
	"IMPORT",
	"GRANT_CORE",
	"REVOKE_CORE",
	"EXTEND_WINDOW",
	"WINDOW_EXPIRED",
	"KICK_OUT",
	"MARK_LEFT",
	"RE_ADMIT",
	"REAPPLY",
]);

/**
 * Every event legal from a state, straight out of `TABLE`. The board console
 * builds its "change role" menu from this so the offered moves cannot drift
 * from the machine — a guard may still reject one at dispatch time.
 */
export function legalEvents(from: StateId): EventType[] {
	return Object.keys(TABLE[from] ?? {}) as EventType[];
}

type ReduceResult = Result<{ next: StateId; effects: Effect[] }, PeopleError>;

function illegal(from: StateId, event: LifecycleEvent): ReduceResult {
	return err({ type: "IllegalTransition", from, event: event.type });
}

type RowRule = (
	state: { kind: StateId },
	event: LifecycleEvent,
	facts: Facts
) => ReduceResult;

/** One listed rule as a machine row: a false guard is the same refusal as an
 *  unlisted event, and the next state and effects come from the rule. */
function ruleAsRow(rule: Rule): RowRule {
	return (state, event, facts) => {
		if (rule.guard && !rule.guard(facts, event))
			return illegal(state.kind, event);
		const next =
			typeof rule.to === "function" ? rule.to(event, facts) : rule.to;
		return ok({ next, effects: rule.effects?.(event, facts) ?? [] });
	};
}

/** One state's row: each event `listed` names runs its rule, and each other
 *  event of `ALL_EVENTS` is refused. */
function rowOf(
	listed: Ruleset
): Partial<Record<EventType, RowRule | "refuse">> {
	const row: Partial<Record<EventType, RowRule | "refuse">> = {};
	for (const type of ALL_EVENTS) {
		// The cast: `listed[type]` is a union of `Rule<Type>`, and each rule is
		// only ever called with events of its own type, which the key guarantees.
		const rule = listed[type] as Rule | undefined;
		row[type] = rule === undefined ? "refuse" : ruleAsRow(rule);
	}
	return row;
}

const lifecycleBuilder = refusingMachine<
	{ kind: StateId },
	LifecycleEvent,
	Facts,
	ReduceResult
>({
	name: "lifecycle",
	refuse: (state, event) => illegal(state.kind, event),
});

type LifecycleTable = Parameters<typeof lifecycleBuilder.on>[0];

/** `TABLE` as the package's rows, one per state the table names. The cast:
 *  the package asks for a row for every `StateId` of the tag, including the
 *  ones no machine state uses, which the machine refuses as unknown. */
function lifecycleRows(): LifecycleTable {
	return Object.fromEntries(
		ALL_STATES.map((state) => [state, rowOf(TABLE[state] ?? {})])
	) as LifecycleTable;
}

const lifecycleMachine = lifecycleBuilder.on(lifecycleRows());

export function reduce(
	from: StateId,
	event: LifecycleEvent,
	facts: Facts
): ReduceResult {
	return lifecycleMachine.transition({ kind: from }, event, facts);
}
