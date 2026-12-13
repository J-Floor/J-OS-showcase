// The board's side of CLI login: the login page reads a pending request by its
// code, and a board member approves or denies it. Only a board member reaches
// either, and a CLI caller never does (no `.viaCli()`).
import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import type { DatabaseReader } from "../_generated/server";
import { logActivity } from "../lib/activity/log.ts";
import { loginStateOf } from "../lib/cliLoginState.ts";
import { can } from "../lib/functions.ts";
import { hashPairingSecret } from "../lib/pairing/secrets.ts";

/** The request a code names, or null. The code is hashed before the lookup. */
async function rowByCode(
	database: DatabaseReader,
	code: string
): Promise<Doc<"cliLogins"> | null> {
	const codeHash = await hashPairingSecret(code);
	return database
		.query("cliLogins")
		.withIndex("by_codeHash", (range) => range.eq("codeHash", codeHash))
		.first();
}

/** The fields the login page shows when there is no request to show. */
const NO_REQUEST = {
	hostname: null,
	ip: null,
	country: null,
	network: null,
	createdAt: null,
	expiresAt: null,
};

/** What the login page shows for one request. */
function pageOf(row: Doc<"cliLogins"> | null, now: number) {
	if (row === null) return { state: loginStateOf(null, now), ...NO_REQUEST };
	return {
		state: loginStateOf(row, now),
		hostname: row.hostname,
		ip: row.ip ?? null,
		country: row.country ?? null,
		network: row.network ?? null,
		createdAt: row.createdAt,
		expiresAt: row.expiresAt,
	};
}

/** The login page's read, for one code. */
export const forPage = can("manage")
	.the("Cli")
	.asQuery({
		args: { code: v.string() },
		handler: async (context, args) =>
			pageOf(await rowByCode(context.db, args.code), Date.now()),
	});

/** Approves or denies a pending request. Returns the state after the call; a decided or expired one changes nothing. */
export const decide = can("manage")
	.the("Cli")
	.asMutation({
		args: {
			code: v.string(),
			decision: v.union(v.literal("approve"), v.literal("deny")),
		},
		handler: async (context, args) => {
			const row = await rowByCode(context.db, args.code);
			const state = loginStateOf(row, Date.now());
			if (row === null || state !== "pending") return { state };
			if (args.decision === "approve") {
				await context.db.patch(row._id, {
					approvedBy: context.viewer._id,
				});
				await logActivity(context, {
					kind: "cli.login_approved",
					actorId: context.viewer._id,
					personId: context.viewer._id,
					label: row.hostname,
					details: { type: "none" },
				});
				return { state: "approved" as const };
			}
			await context.db.patch(row._id, {
				denied: true,
				deniedBy: context.viewer._id,
			});
			await logActivity(context, {
				kind: "cli.login_denied",
				actorId: context.viewer._id,
				personId: context.viewer._id,
				label: row.hostname,
				details: { type: "none" },
			});
			return { state: "denied" as const };
		},
	});
