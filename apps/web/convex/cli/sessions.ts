// The board's list and revoke of its own CLI sessions, and the cleanup that
// ends them when a person loses board level. Web only: a CLI session cannot
// list or end sessions, so neither function is annotated `.viaCli()`.
import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { MutationCtx } from "../_generated/server";
import { logActivity } from "../lib/activity/log.ts";
import { expireSessionApprovals } from "../lib/approvalConsume.ts";
import {
	authSessionById,
	cliHostnameOf,
	cliSessionsOf,
	deleteSessionsWhere,
	type AuthSession,
} from "../lib/authRecords.ts";
import { can, internalMutation } from "../lib/functions.ts";
import { refuse } from "../lib/result.ts";
import { isBoardLevel } from "../lib/roles.ts";

/** The CLI session `sessionId` names, when it belongs to login `userId`. Another
 *  person's session and an unknown one refuse the same way. */
async function ownCliSession(
	context: MutationCtx,
	sessionId: string,
	userId: string
): Promise<AuthSession> {
	const session = await authSessionById(context, sessionId);
	const isOwnCli =
		session?.userId === userId && cliHostnameOf(session) !== null;
	if (!isOwnCli) refuse({ type: "CliSessionNotFound" });
	return session;
}

/** Ends one CLI session: its approvals, its auth row, and the login rows it was minted from. */
async function endCliSession(
	context: MutationCtx,
	sessionId: string
): Promise<void> {
	await expireSessionApprovals(context, sessionId, Date.now());
	await deleteSessionsWhere(context, [{ field: "_id", value: sessionId }]);
	await context.runMutation(internal.cli.loginInternal.forgetSession, {
		sessionId,
	});
}

/** The hostname a CLI session was minted for, as a log label. */
function labelOf(session: AuthSession): string {
	return cliHostnameOf(session) ?? "CLI session";
}

/** The caller's own CLI sessions. */
export const mine = can("manage")
	.the("Cli")
	.asQuery({
		args: {},
		handler: async (context) => {
			const userId = context.viewer.authUserId;
			if (userId === undefined) return [];
			const sessions = await cliSessionsOf(context, userId);
			return Promise.all(
				sessions.map(async (session) => {
					const login = await context.db
						.query("cliLogins")
						.withIndex("by_sessionId", (range) =>
							range.eq("sessionId", session._id)
						)
						.first();
					return {
						sessionId: session._id,
						hostname:
							login?.hostname ?? cliHostnameOf(session) ?? "",
						network: login?.network,
						country: login?.country,
						lastUsedAt: session.updatedAt,
						expiresAt: session.expiresAt,
					};
				})
			);
		},
	});

/** Ends one of the caller's own CLI sessions. Another person's session refuses as an unknown one. */
export const revoke = can("manage")
	.the("Cli")
	.asMutation({
		args: { sessionId: v.string() },
		handler: async (context, args) => {
			const userId = context.viewer.authUserId;
			if (userId === undefined) refuse({ type: "CliSessionNotFound" });
			const session = await ownCliSession(
				context,
				args.sessionId,
				userId
			);
			await logActivity(context, {
				kind: "cli.session_revoked",
				actorId: context.viewer._id,
				personId: context.viewer._id,
				label: labelOf(session),
				details: { type: "none" },
			});
			await endCliSession(context, session._id);
		},
	});

/** Ends every CLI session of a person who lost board level. Web sessions stay. */
export const revokeAllFor = internalMutation({
	args: { personId: v.id("people") },
	handler: async (context, args) => {
		const person = await context.db.get(args.personId);
		// The job runs in a later transaction than the demotion. A person made
		// board level again since keeps their CLI sessions.
		if (person?.authUserId === undefined || isBoardLevel(person.tier))
			return;
		const sessions = await cliSessionsOf(context, person.authUserId);
		for (const session of sessions) {
			await endCliSession(context, session._id);
			await logActivity(context, {
				kind: "cli.session_revoked",
				system: true,
				personId: person._id,
				label: labelOf(session),
				details: { type: "none" },
			});
		}
	},
});
