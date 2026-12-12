/* oxlint-disable eslint/no-restricted-imports -- the one module that builds functions from the raw generated builders; every other module imports the trigger-wrapped ones from here */
import {
	customAction,
	customCtx,
	customMutation,
	customQuery,
} from "convex-helpers/server/customFunctions";
import { Triggers } from "convex-helpers/server/triggers";
import { makeFunctionReference } from "convex/server";
import { v } from "convex/values";

import type { DataModel } from "../_generated/dataModel";
import {
	action,
	httpAction,
	internalAction,
	internalMutation as rawInternalMutation,
	internalQuery,
	mutation as rawMutation,
	query,
	type ActionCtx,
	type MutationCtx,
	type QueryCtx,
} from "../_generated/server";

import { requireCaller } from "./authGuard.ts";
import { registerCascadeTriggers } from "./cascadeTriggers.ts";
import type { AuthError } from "./errors/auth.ts";
import type { Tier } from "./lifecycleTypes.ts";
import { registerLinkTriggers } from "./linkTriggers.ts";
import { tiersFor, type Action, type SubjectOf } from "./permissions.ts";
import { refuse, unwrap } from "./result.ts";

/** Runs on every write made through the builders below. Register a table's
 *  triggers in its own lib module and call it from here, so every builder
 *  sees them before the first write. */
export const triggers = new Triggers<DataModel>();
registerLinkTriggers(triggers);
registerCascadeTriggers(triggers);

const mutation = customMutation(rawMutation, customCtx(triggers.wrapDB));
// tsgolint-disable-next-line gated-endpoints -- this module defines the builders; internalMutation is the trigger-wrapped one the allowed list names
export const internalMutation = customMutation(
	rawInternalMutation,
	customCtx(triggers.wrapDB)
);
export { httpAction, internalAction, internalQuery };

/**
 * The builders for a function the permission table gates:
 * `can("manage").the("Guests").asMutation({...})`. The tiers come from
 * `PERMISSIONS`, which also builds the app's ability.
 */
export function can<ActionName extends Action>(action: ActionName) {
	return {
		the: (subject: SubjectOf<ActionName> & string) =>
			forTiers(tiersFor(action, subject)),
	};
}

/**
 * The builders for a function whose check is more than a tier set: door
 * presence, the caller's own row or onboarding. Its handler must call
 * `requireCaller(...).toBeAmong`, `personForCurrentUser` or a helper or
 * internal query that does; `security.invariants.test.ts` fails a handler that
 * reaches none.
 */
export const gatedInHandler = {
	asQuery: query,
	asMutation: mutation,
	asAction: action,
};

/**
 * The builders for a function public by design: sign-in, public forms,
 * emailed confirm links, the public event page. Each one is listed with its
 * reason in `PUBLIC_ON_PURPOSE` (`security.invariants.test.ts`), which also
 * fails a `publicEndpoint` function that is not listed there.
 */
export const publicEndpoint = {
	asQuery: query,
	asMutation: mutation,
	asAction: action,
};

/** For an action's gate (an action has no database): the refusal
 *  `requireCaller(...).toBeAmong` gives the caller for these tiers, or null. */
export const callerRefusal = internalQuery({
	args: { tiers: v.array(v.string()) },
	handler: async (context, { tiers }): Promise<AuthError | null> => {
		const person = await requireCaller(context).toBeAmong(tiers as Tier[]);
		return person.isErr() ? person.error : null;
	},
});

const CALLER_REFUSAL = makeFunctionReference<
	"query",
	{ tiers: string[] },
	AuthError | null
>("lib/functions:callerRefusal");

/** A query, a mutation and an action open to these tiers only. A query or
 *  mutation handler finds the caller's person row on `context.viewer`; an
 *  action has none. */
function forTiers(tiers: readonly Tier[]) {
	async function viewer(context: QueryCtx) {
		return {
			viewer: unwrap(await requireCaller(context).toBeAmong(tiers)),
		};
	}
	return {
		asQuery: customQuery(query, customCtx(viewer)),
		asMutation: customMutation(
			rawMutation,
			customCtx(async (context: MutationCtx) => ({
				...triggers.wrapDB(context),
				...(await viewer(context)),
			}))
		),
		asAction: customAction(
			action,
			customCtx(async (context: ActionCtx) => {
				const refusal = await context.runQuery(CALLER_REFUSAL, {
					tiers: [...tiers],
				});
				if (refusal !== null) refuse(refusal);
				return {};
			})
		),
	};
}
