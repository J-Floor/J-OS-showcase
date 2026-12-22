import type { MutationCtx } from "../_generated/server";

import { peopleByEmail } from "./emailAddress.ts";

export type AuthUser = { _id: string; email: string } & Record<string, unknown>;

export type LinkOutcome = "linked" | "unchanged" | "noPerson" | "ambiguous";

const HOLDERS_TO_READ = 2;
const LOGIN_HOLDERS_TO_READ = 2;

export async function unlinkLogin(
	context: MutationCtx,
	userId: string
): Promise<void> {
	const holders = await context.db
		.query("people")
		.withIndex("by_authUserId", (range) => range.eq("authUserId", userId))
		.take(LOGIN_HOLDERS_TO_READ);
	for (const holder of holders)
		await context.db.patch(holder._id, { authUserId: undefined });
}

/**
 * Link `user` to the person who holds its email. Runs when someone signs in,
 * which proves they own the address, so matching on email is the claim step.
 * Any other person still carrying this login loses it first, so one login
 * names one person. Several people on one address are left unlinked: the
 * board resolves those with a merge.
 */
export async function linkLogin(
	context: MutationCtx,
	user: AuthUser,
	options: { dryRun?: boolean } = {}
): Promise<LinkOutcome> {
	const holders = await peopleByEmail(context, user.email).take(
		HOLDERS_TO_READ
	);
	if (holders.length === 0) return "noPerson";
	if (holders.length > 1) return "ambiguous";
	const [person] = holders;
	if (person.authUserId === user._id) return "unchanged";
	if (options.dryRun === true) return "linked";
	await unlinkLogin(context, user._id);
	await context.db.patch(person._id, { authUserId: user._id });
	return "linked";
}
