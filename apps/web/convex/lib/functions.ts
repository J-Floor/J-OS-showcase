/* eslint-disable no-restricted-imports -- the one module that builds functions from the raw generated builders; every other module imports the trigger-wrapped ones from here */
import {
	customCtx,
	customMutation,
	customQuery,
} from "convex-helpers/server/customFunctions";
import { Triggers } from "convex-helpers/server/triggers";

import type { DataModel } from "../_generated/dataModel";
import {
	action,
	httpAction,
	internalAction,
	internalMutation as rawInternalMutation,
	internalQuery,
	mutation as rawMutation,
	query,
	type MutationCtx,
	type QueryCtx,
} from "../_generated/server";

import { requireRole } from "./authGuard.ts";
import { registerCascadeTriggers } from "./cascadeTriggers.ts";
import type { Tier } from "./lifecycleTypes.ts";
import { registerLinkTriggers } from "./linkTriggers.ts";
import { unwrap } from "./result.ts";
import {
	ACCESS_TIERS,
	BOARD_LEVEL,
	COMMUNITY_TIERS,
	CORE_AND_BOARD,
} from "./roles.ts";

/** Runs on every write made through the builders below. Register a table's
 *  triggers in its own lib module and call it from here, so every builder
 *  sees them before the first write. */
export const triggers = new Triggers<DataModel>();
registerLinkTriggers(triggers);
registerCascadeTriggers(triggers);

export const mutation = customMutation(rawMutation, customCtx(triggers.wrapDB));
export const internalMutation = customMutation(
	rawInternalMutation,
	customCtx(triggers.wrapDB)
);
export { action, httpAction, internalAction, internalQuery, query };

/** A query and a mutation open to these tiers only. The handler finds the
 *  caller's person row on `context.viewer`. */
function forTiers(tiers: readonly Tier[]) {
	async function viewer(context: QueryCtx) {
		return { viewer: unwrap(await requireRole(context, tiers)) };
	}
	return {
		query: customQuery(query, customCtx(viewer)),
		mutation: customMutation(
			rawMutation,
			customCtx(async (context: MutationCtx) => ({
				...triggers.wrapDB(context),
				...(await viewer(context)),
			}))
		),
	};
}

export const forBoard = forTiers(BOARD_LEVEL);
export const forCoreAndBoard = forTiers(CORE_AND_BOARD);
export const forCommunity = forTiers(COMMUNITY_TIERS);
export const forSignedIn = forTiers(ACCESS_TIERS);
