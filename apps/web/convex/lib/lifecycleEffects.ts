// apps/web/convex/lib/lifecycleEffects.ts
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { type MutationCtx } from "../_generated/server";
import { scheduleGuestExpiringSoon } from "../notify/guests.ts";
import { notify } from "../notify/notify.ts";

import { logActivity } from "./activity/log.ts";
import { onboardingWithoutStep } from "./lifecycle.ts";
import { type Effect, type LifecycleEvent } from "./lifecycleTypes.ts";
import { displayName } from "./names.ts";
import { formerOfTier } from "./roles.ts";
import { SITE_TIMEZONE, zonedLocalFromEpoch } from "./time.ts";

/** The local day a window's end is stored as (the wall clock in the site zone), or undefined for an
 *  open-ended grant. The held-call card reads the same value (`people.ts`), so a card and the sheet agree. */
export function windowLocalOf(until: number | undefined): string | undefined {
	return until === undefined
		? undefined
		: zonedLocalFromEpoch(until, SITE_TIMEZONE);
}

type EffectOf<Kind extends Effect["type"]> = Extract<Effect, { type: Kind }>;

type EffectHandler<Kind extends Effect["type"]> = (
	context: MutationCtx,
	person: Doc<"people">,
	effect: EffectOf<Kind>,
	event: LifecycleEvent
) => Promise<void>;

async function scheduleEffectEmail(
	context: MutationCtx,
	person: Doc<"people">,
	template: EffectOf<"EMAIL">["template"]
): Promise<void> {
	switch (template) {
		case "rejection":
			await context.scheduler.runAfter(
				0,
				internal.notifications.sendRejectionEmail,
				{
					email: person.email,
					name: person.firstName,
					venture: person.venture?.name ?? "your venture",
				}
			);
			return;
		case "memberUpgrade":
			await context.scheduler.runAfter(
				0,
				internal.notifications.sendMemberUpgradeEmail,
				{ email: person.email }
			);
			return;
		case "applicationReceived":
			await context.scheduler.runAfter(
				0,
				internal.notifications.sendApplicationReceivedEmail,
				{ email: person.email }
			);
			return;
		case "approval":
			await context.scheduler.runAfter(
				0,
				internal.notifications.sendApprovalEmail,
				{
					email: person.email,
				}
			);
	}
}

const EFFECT_HANDLERS: { [Kind in Effect["type"]]: EffectHandler<Kind> } = {
	EMAIL: async (context, person, effect) => {
		// Every lifecycle email is auditable: one row per send, with the template.
		await logActivity(context, {
			kind: "person.email",
			personId: person._id,
			system: true,
			details: { type: "email", template: effect.template },
		});
		await scheduleEffectEmail(context, person, effect.template);
	},
	NOTIFY_BOARD: async (context, person) => {
		await notify(context, "newApplication", {
			personId: person._id,
			applicantName: displayName(person),
			venture: person.venture?.name ?? "—",
		});
	},
	RESET_STEP: async (context, person, effect) => {
		// Nothing to reset: a fresh applicant keeps having no onboarding record.
		if (!person.onboarding || !(effect.step in person.onboarding.steps))
			return;
		await context.db.patch(person._id, {
			onboarding: onboardingWithoutStep(person.onboarding, effect.step),
		});
	},
	SET_WINDOW: async (context, person, effect) => {
		await context.db.patch(person._id, {
			// Only STAMP the start when there isn't one. `EXTEND_WINDOW` reuses
			// this effect; re-stamping `accessFrom` on every extension rewrites
			// the window start and, with it, the "from" date in the guest
			// approval email and the Guests tab's "joined" column.
			accessFrom: person.accessFrom ?? Date.now(),
			// `undefined` here is an OPEN-ENDED grant, and Convex reads it as
			// "remove the field" — which is exactly right: `windowOpen` treats a
			// missing `accessUntil` as a window that never closes, and
			// `sendApprovalEmail` switches to its windowless variant.
			accessUntil: effect.until,
			// Model B source-of-truth: the wall-clock+zone the epoch represents,
			// so a future IANA rule change can be recomputed. undefined =
			// open-ended grant.
			accessUntilLocal: windowLocalOf(effect.until),
		});
	},
	CLEAR_WINDOW: async (context, person) => {
		await context.db.patch(person._id, {
			accessFrom: undefined,
			accessUntil: undefined,
			accessUntilLocal: undefined,
		});
	},
	SET_HOST: async (context, person, effect) => {
		await context.db.patch(person._id, { hostedById: effect.hostedById });
	},
	SCHEDULE_WINDOW_EXPIRY: async (context, person, effect) => {
		await context.scheduler.runAt(
			effect.at,
			internal.lifecycle.windowExpired,
			{
				personId: person._id,
			}
		);
		await scheduleGuestExpiringSoon(
			context,
			person._id,
			effect.at,
			person.accessUntil
		);
	},
	// `revokeUnlessBreakGlass` returns a discriminated
	// `RevokeUnlessBreakGlassResult` and REJECTS on a door-provider error.
	// Scheduling discards both: the promise here
	// resolves once the job is queued, so there is nothing to read and
	// nothing to catch — it must not fail the transition that caused it.
	// There is no nightly sweep behind it any more: a failed revoke shows
	// as a failed scheduled run in the dashboard and is re-run by hand
	// (README, door access section). A grant needs nothing — the app opens
	// the door off `access()` directly.
	RECONCILE_DOOR: async (context, person, _effect, event) => {
		await context.scheduler.runAfter(
			0,
			internal.doorRevoke.revokeUnlessBreakGlass,
			{
				personId: person._id,
				trigger: "lifecycle",
				detail: event.type,
			}
		);
	},
	SET_DENIED_AT: async (context, person) => {
		await context.db.patch(person._id, { deniedAt: Date.now() });
	},
	CLEAR_DENIED_AT: async (context, person) => {
		await context.db.patch(person._id, { deniedAt: undefined });
	},
	RESET_SCORE: async (context, person) => {
		// Skip the patch entirely when there is no `board` object to clear —
		// a fresh prospect who was never scored has none, and patching one in
		// just to hold `{ score: undefined }` is dashboard noise with no
		// observable effect.
		if (person.board === undefined) return;
		const board = { ...person.board };
		delete board.score;
		await context.db.patch(person._id, { board });
	},
	SET_FORMER: async (context, person, effect) => {
		await context.db.patch(person._id, {
			formerOf: formerOfTier(person.tier),
			formerReason: effect.reason,
			accessFrom: undefined,
			accessUntil: undefined,
			accessUntilLocal: undefined,
		});
	},
};

/**
 * Execute one declarative effect. Every database and scheduler write lives here.
 *
 * `person` is the PRE-PATCH document. That matters: `SET_FORMER` has to read the
 * tier the person is leaving, and every other effect either uses only `_id` or
 * reads a field (`onboarding`, `board`, `email`) that the tier/stage patch does
 * not touch. Handing effects the post-patch row is what made `SET_FORMER` store
 * `formerOf: undefined` for everyone.
 *
 * Every effect also reads that SAME pre-patch `person` — none of them re-fetch
 * between calls. That is fine today because no rule's effect list writes the
 * same field twice, but it does not compose: two effects in one rule that both
 * patch the same field would have the second clobber the first rather than
 * building on it (each one's patch is computed from the field's ORIGINAL
 * value, not whatever the previous effect in the same `effects` array just
 * wrote). Keep that in mind before adding a rule with two effects on one
 * field.
 */
export async function runEffect(
	context: MutationCtx,
	person: Doc<"people">,
	effect: Effect,
	event: LifecycleEvent
): Promise<void> {
	// TypeScript cannot correlate `effect.type` with its handler's narrowed
	// argument, so the lookup is widened to accept any effect.
	const handler = EFFECT_HANDLERS[effect.type] as EffectHandler<
		Effect["type"]
	>;
	await handler(context, person, effect, event);
}
