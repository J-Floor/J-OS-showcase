// apps/web/convex/lifecycle.ts
import { invariant } from "@j-os/result";
import { v } from "convex/values";
import { err, ok, type Result } from "neverthrow";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { fieldChanges } from "./lib/activity/fieldEdits.ts";
import { logActivity } from "./lib/activity/log.ts";
import { checkBoardEvent } from "./lib/boardEvents.ts";
import { TRIAGE_BATCH_MAX } from "./lib/constants.ts";
import { personForCurrentUser } from "./lib/currentPerson.ts";
import { isLiveStage } from "./lib/derive.ts";
import type { PeopleError } from "./lib/errors/people.ts";
import { can, internalMutation } from "./lib/functions.ts";
import {
	factsFor,
	isMembershipActive,
	reduce,
	stateOf,
} from "./lib/lifecycle.ts";
import { runEffect } from "./lib/lifecycleEffects.ts";
import {
	type Effect,
	type Facts,
	type LifecycleEvent,
	type StateId,
	type Tier,
} from "./lib/lifecycleTypes.ts";
import { unwrap } from "./lib/result.ts";
import { ROLE_TIERS } from "./lib/roles.ts";
import { checkBatch } from "./lib/validate.ts";
import { clearable } from "./lib/validate.ts";
import {
	notifyGuestAccessChanged,
	notifyGuestExpired,
	notifyGuestWindowChanged,
} from "./notify/guests.ts";

/** The tier `loadFacts` reads compliance and steps against (see there). */
function targetTier(person: Doc<"people">, event: LifecycleEvent): Tier {
	// oxlint-disable-next-line jos/no-hand-rolled-machine -- reads the event to name the tier a person moves into; it decides no next state
	switch (event.type) {
		case "SET_ROLE":
			return event.tier;
		case "APPROVE_GUEST":
			return "guest";
		case "APPROVE_MEMBER":
			return "member";
		default:
			return person.tier === "former"
				? (person.formerOf ?? "member")
				: person.tier;
	}
}

/**
 * Everything guards may read. Loaded once, before the reducer runs.
 *
 * `selfStepsComplete` is keyed off TIER, not the legacy person type: keying it
 * off `type` returned an empty required-step list for applicants and core
 * members, so `selfStepsComplete` was vacuously true and anyone could activate
 * with zero steps done.
 *
 * `targetTier` is why `RE_ADMIT`, `SET_ROLE` and the two approvals work. Facts
 * are computed from the PRE-transition row, but these events move a person into
 * a tier they are not in yet, and ALL resolve their stage through `canActivate`.
 * Evaluating the guard against the tier they are leaving makes it vacuously true
 * in each case, which is the same bug three times:
 *
 * - `RE_ADMIT` from `former.active`: `agreementVariantFor("former")` is null (so
 *   `compliance` is "met") and `requiredSelfStepIds("former")` is `[]` (so
 *   `.every()` on an empty array is true). The `onboarding` branch becomes dead
 *   code and every re-admitted person lands in `${tier}.active`.
 * - `SET_ROLE` demoting a board member: `agreementVariantFor("board")` is null
 *   too — board tier never needed an agreement — so a board member who has
 *   never signed one would demote straight into `member.active`.
 * - `APPROVE_GUEST` / `APPROVE_MEMBER` from a prospect state: the prospect tier
 *   has no variant either. A re-applicant (an expired guest, a former member)
 *   keeps the steps they ticked, so approval into the other tier landed them in
 *   onboarding with every step done and the new agreement unsigned: the
 *   "Almost there" dead end.
 *
 * All end at "no agreement on file and nothing left to ask", one of the exact
 * observed failures this spec exists to kill. So compliance and the step list
 * are evaluated against the tier the event moves them INTO.
 *
 * THREE MORE rules now resolve through `canActivate` — `GRANT_CORE`,
 * `REVOKE_CORE` and `EXTEND_WINDOW` when it leaves `guest.expired` — and none of
 * them needs a `target` arm here. That is not an oversight, it is arithmetic:
 * `agreementVariantFor` maps member and core to the SAME "member" variant, and
 * `requiredSelfStepIds` returns the same list for guest, member and core. So
 * evaluating member↔core against either tier gives an identical answer, and the
 * expired guest is still a guest. Adding arms for them would be dead code that
 * looks load-bearing. If a future tier ever gets its own agreement variant or
 * its own step list, that stops being true and this comment becomes the bug
 * report.
 *
 * `windowOpen` is deliberately NOT re-targeted: it is a property of the row's
 * own access window, and no event changes which window applies.
 */
export async function loadFacts(
	context: Pick<QueryCtx, "db">,
	person: Doc<"people">,
	event: LifecycleEvent
): Promise<Facts> {
	const signatures = await context.db
		.query("signatures")
		.withIndex("by_person", (range) => range.eq("personId", person._id))
		.collect();
	return factsFor(
		person,
		signatures.map((signature) => signature.variant),
		targetTier(person, event),
		Date.now()
	);
}

/** The actor of a log row: the person who acted, or `system` for a job or
 *  anything with no person behind it. */
export function actorFor(
	actorId: Id<"people"> | undefined
): { actorId: Id<"people"> } | { system: true } {
	return actorId === undefined ? { system: true } : { actorId };
}

/** Board member behind the current call, or undefined for system events. */
export async function currentActorId(
	context: MutationCtx
): Promise<Id<"people"> | undefined> {
	const actor = await personForCurrentUser(context);
	return actor?._id;
}

/**
 * The reducer's verdict on `event` for this person, without writing. The one
 * copy of load-facts-then-reduce: `applyEvent` and `checkEventLegal` both run
 * it, so they cannot disagree. The event goes in: two edges (RE_ADMIT,
 * SET_ROLE) resolve their stage against the tier they move INTO, not the one
 * the row is in.
 */
async function planEvent(
	context: MutationCtx,
	person: Doc<"people">,
	event: LifecycleEvent
): Promise<Result<{ next: StateId; effects: Effect[] }, PeopleError>> {
	return reduce(
		stateOf(person),
		event,
		await loadFacts(context, person, event)
	);
}

/**
 * The single write path for lifecycle state: load facts, reduce, patch, log,
 * run effects. Nothing else in the codebase may write `tier`/`stage`.
 *
 * `reduce` refuses before the first write, so an illegal event leaves the row
 * and the audit log untouched.
 */
export async function applyEvent(
	context: MutationCtx,
	personId: Id<"people">,
	event: LifecycleEvent,
	actorId?: Id<"people">
): Promise<Result<StateId, PeopleError>> {
	const person = await context.db.get(personId);
	invariant(person, "Person not found");

	const from = stateOf(person);
	const transition = await planEvent(context, person, event);
	if (transition.isErr()) return err(transition.error);
	const { next, effects } = transition.value;

	const [tier, stage] = next.split(".") as [
		NonNullable<Doc<"people">["tier"]>,
		NonNullable<Doc<"people">["stage"]>,
	];
	// `stageSince` is re-stamped ONLY on a real state change. SET_SCORE
	// (prospect.queued -> prospect.queued), EXTEND_WINDOW and REAPPLY-from-
	// unverified are all self-loops, and `personStatus.since` ("in this state 23
	// days") is the spec's only stuck-person signal — a board re-score must not
	// reset it to zero.
	const now = Date.now();
	await context.db.patch(personId, {
		tier,
		stage,
		...(next === from ? {} : { stageSince: now }),
		// A row already active before the backfill keeps the time it got there.
		...(isMembershipActive(next) && person.activatedAt === undefined
			? {
					activatedAt: isMembershipActive(from)
						? person.stageSince
						: now,
				}
			: {}),
	});
	await logActivity(context, {
		kind: "person.transition",
		personId,
		...actorFor(actorId),
		details: { type: "transition", event: event.type, from, to: next },
	});

	for (const effect of effects)
		await runEffect(context, person, effect, event);
	// After the effects, so the notification reads the new window. These two
	// events are exactly what `setGuestAccess` and `upgradeGuestToMember` apply
	// (PROMOTE_TO_MEMBER is only legal from guest states).
	// oxlint-disable-next-line jos/no-hand-rolled-machine -- picks the notification after the transition; it decides no next state
	if (event.type === "EXTEND_WINDOW")
		await notifyGuestWindowChanged(context, personId, person.accessUntil);
	// oxlint-disable-next-line jos/no-hand-rolled-machine -- picks the notification after the transition; it decides no next state
	if (event.type === "PROMOTE_TO_MEMBER")
		await notifyGuestAccessChanged(context, personId, "upgraded");
	return ok(next);
}

/**
 * `applyEvent` for callers where "not legal right now" is an ordinary outcome:
 * a scheduled window expiry whose window was extended, or an onboarding step
 * that is not the last one. Returns null for an illegal move.
 */
export async function applyEventIfLegal(
	context: MutationCtx,
	personId: Id<"people">,
	event: LifecycleEvent,
	actorId?: Id<"people">
): Promise<StateId | null> {
	const result = await applyEvent(context, personId, event, actorId);
	return result.isErr() && result.error.type === "IllegalTransition"
		? null
		: unwrap(result);
}

/**
 * Whether `event` is legal for the person now, without writing: the check a
 * batch runs on every person before its first write. Same facts and reducer
 * as `applyEvent`, so the two cannot disagree.
 */
export async function checkEventLegal(
	context: MutationCtx,
	personId: Id<"people">,
	event: LifecycleEvent
): Promise<Result<void, PeopleError>> {
	const person = await context.db.get(personId);
	invariant(person, "Person not found");
	const transition = await planEvent(context, person, event);
	return transition.isErr() ? err(transition.error) : ok();
}

/**
 * The batch shape shared by every all-or-nothing triage call: the bound and
 * duplicates, the board-event checks, then legality for every person. Only
 * after all of that does `apply` write, once per person, in order.
 */
export async function applyToAll(
	context: MutationCtx,
	personIds: Id<"people">[],
	event: LifecycleEvent,
	apply: (personId: Id<"people">) => Promise<void>
): Promise<void> {
	unwrap(checkBatch(personIds, TRIAGE_BATCH_MAX));
	unwrap(await checkBoardEvent(context, event, Date.now()));
	for (const personId of personIds)
		unwrap(await checkEventLegal(context, personId, event));
	for (const personId of personIds) await apply(personId);
}

/**
 * Append a field-edit row to the activity log. One field per call; the values
 * are kept only for allow-listed scalars (`fieldChanges`). Nothing is logged
 * when the field did not change, and the existing editors commit on blur, so
 * this is one row per deliberate edit rather than one per keystroke.
 */
export async function logFieldEdit(
	context: MutationCtx,
	{
		personId,
		field,
		before,
		after,
		actorId,
	}: {
		personId: Id<"people">;
		field: string;
		before: unknown;
		after: unknown;
		actorId?: Id<"people"> | undefined;
	}
): Promise<void> {
	const changes = fieldChanges(
		"people",
		{ [field]: before },
		{ [field]: after }
	);
	if (changes.length === 0) return;
	const [change] = changes;
	await logActivity(context, {
		kind: "person.field_edit",
		personId,
		...actorFor(actorId),
		details: change,
	});
}

/** The tiers `SET_ROLE` can target; `people.addDirect` takes the same set. */
export const roleTier = v.union(...ROLE_TIERS.map((tier) => v.literal(tier)));

// IMPORT is deliberately absent: it is an internal edge for the Notion
// importer, reached through `applyEvent`, never over the wire.
const lifecycleEvent = v.union(
	v.object({ type: v.literal("VERIFY_EMAIL") }),
	v.object({ type: v.literal("SET_SCORE") }),
	v.object({
		type: v.literal("APPROVE_GUEST"),
		// Optional: an open-ended guest has no end date. See the note on the
		// event in `lib/lifecycleTypes.ts`.
		until: v.optional(v.number()),
		hostedById: v.optional(v.id("people")),
	}),
	v.object({ type: v.literal("APPROVE_MEMBER") }),
	v.object({ type: v.literal("DENY") }),
	v.object({ type: v.literal("UNDENY") }),
	v.object({ type: v.literal("ONBOARDING_PROGRESSED") }),
	v.object({ type: v.literal("PROMOTE_TO_MEMBER") }),
	v.object({ type: v.literal("PROMOTE_TO_BOARD") }),
	// Every role move, both directions. `member` and `core` are targets too:
	// demoting a board member is a legitimate board act and there is no other
	// non-destructive way out of board.active.
	v.object({ type: v.literal("SET_ROLE"), tier: roleTier }),
	v.object({ type: v.literal("GRANT_CORE") }),
	v.object({ type: v.literal("REVOKE_CORE") }),
	v.object({ type: v.literal("EXTEND_WINDOW"), until: v.number() }),
	v.object({ type: v.literal("WINDOW_EXPIRED") }),
	v.object({ type: v.literal("KICK_OUT") }),
	v.object({ type: v.literal("MARK_LEFT") }),
	v.object({ type: v.literal("RE_ADMIT") }),
	v.object({ type: v.literal("REAPPLY") })
);

export const transition = can("manage")
	.the("Community")
	.viaCli({
		command: "people.transition",
		entity: "person",
		done: "moved",
		action: "move",
		target: "personId",
		describe:
			"Apply one lifecycle event, such as a stage or access change, to a person.",
		whenToUse:
			"Use when a person's stage or access changes after a decision made in an email, a call or a meeting, so J floor applies the change and the person is told. For one person's details, use people update; for several people at once, use people transition-many.",
		approval: ["access", "notify"],
		notified: "the guest and the board",
	})
	.asMutation({
		args: { personId: v.id("people"), event: lifecycleEvent },
		handler: async (context, { personId, event }) => {
			unwrap(await checkBoardEvent(context, event, Date.now()));
			return unwrap(
				await applyEvent(
					context,
					personId,
					event,
					await currentActorId(context)
				)
			);
		},
	});

/** One lifecycle event for several people, all or none: every person is
 *  checked before the first write. The client splits a larger selection
 *  into calls of at most TRIAGE_BATCH_MAX. */
export const transitionMany = can("manage")
	.the("Community")
	.viaCli({
		command: "people.transition-many",
		entity: "person",
		done: "moved",
		action: "move",
		target: "personIds",
		describe:
			"Apply one lifecycle event to several people at once, all or none.",
		whenToUse:
			"Use when the board makes the same stage or access change for a batch of people after a meeting or a decision by email. Every person is checked first; if one fails, none change. For a single person, use people transition.",
		approval: ["access", "notify"],
		notified: "the guest and the board",
	})
	.asMutation({
		args: { personIds: v.array(v.id("people")), event: lifecycleEvent },
		handler: async (context, { personIds, event }) => {
			await applyToAll(context, personIds, event, async (personId) => {
				unwrap(
					await applyEvent(
						context,
						personId,
						event,
						context.viewer._id
					)
				);
			});
			return null;
		},
	});

/**
 * Target of the SCHEDULE_WINDOW_EXPIRY effect, scheduled for the exact
 * `accessUntil` instant. Re-checks on fire: extending the window after
 * scheduling makes the stale job an ordinary no-op, because the machine's own
 * guard (`!windowOpen`) rejects it.
 */
export const windowExpired = internalMutation({
	args: { personId: v.id("people") },
	handler: async (context, { personId }) => {
		const next = await applyEventIfLegal(context, personId, {
			type: "WINDOW_EXPIRED",
		});
		if (next !== null) await notifyGuestExpired(context, personId);
		return null;
	},
});

export const SWEEP_BATCH = 100;

/**
 * Nightly backstop for windows that closed while the scheduler was down, or for
 * guests whose window was set before scheduled expiry existed. Registered as a
 * cron in Task 22. Walks the guest tier one page at a time and reschedules
 * itself with the next cursor, so a large cohort converges instead of
 * overrunning one transaction.
 */
export const sweepExpiredWindows = internalMutation({
	args: { cursor: clearable(v.string()) },
	handler: async (context, { cursor }): Promise<{ expired: number }> => {
		const page = await context.db
			.query("people")
			.withIndex("by_tier_and_formerOf", (range) =>
				range.eq("tier", "guest")
			)
			.paginate({ numItems: SWEEP_BATCH, cursor: cursor ?? null });
		let expired = 0;
		for (const guest of page.page) {
			// Both stages the machine has a WINDOW_EXPIRED edge from: a guest
			// whose window closes before they finish onboarding must expire too,
			// or they sit in `guest.onboarding` with no way forward.
			if (!isLiveStage(guest.stage)) continue;
			const next = await applyEventIfLegal(context, guest._id, {
				type: "WINDOW_EXPIRED",
			});
			if (next !== null) {
				expired++;
				await notifyGuestExpired(context, guest._id);
			}
		}
		if (!page.isDone)
			await context.scheduler.runAfter(
				0,
				internal.lifecycle.sweepExpiredWindows,
				{ cursor: page.continueCursor }
			);
		return { expired };
	},
});
