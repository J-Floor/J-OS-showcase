// The internal half of CLI login: the start row, the poll's claim (which mints
// the session), the login email, and the best-effort RDAP network lookup.
// Public entry points are in `cli/login.ts` and the routes in `convex/http.ts`.
import { v } from "convex/values";
import { ResultAsync } from "neverthrow";

import { components, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { createAuth } from "../auth.ts";
import { notice } from "../emails/generated/notice.ts";
import {
	cliSecurityUrl,
	emailUrls,
	manageNotificationsUrl,
} from "../emails/urls.ts";
import { logActivity } from "../lib/activity/log.ts";
import {
	CLI_LOGIN_LIMITS,
	isCountryCode,
	isLookupIp,
} from "../lib/cliLoginPaths.ts";
import { loginStateOf } from "../lib/cliLoginState.ts";
import { CLI_USER_AGENT_PREFIX } from "../lib/cliSpec.ts";
import { sendEmail } from "../lib/email.ts";
import {
	internalAction,
	internalMutation,
	internalQuery,
} from "../lib/functions.ts";
import type { JobResult } from "../lib/jobRun.ts";
import type { Tier } from "../lib/lifecycleTypes.ts";
import { displayName } from "../lib/names.ts";
import { isBoardLevel } from "../lib/roles.ts";
import { LOCALE, SITE_TIMEZONE } from "../lib/time.ts";

const ENDED_BATCH = 50;
const NETWORK_NAME_MAX = 120;
const RDAP_BASE = "https://rdap.org/ip/";

/** What a poll's claim answers, before the route turns it into HTTP. */
export type ClaimResult =
	| { status: "pending" | "expired" | "unknown" | "denied" }
	| {
			status: "paired";
			sessionToken: string;
			person: { name: string; tier: Tier };
			expiresAt: number;
	  };

/** Writes the start row: hashes only, with the caller's hostname and where the call came from. */
export const startLogin = internalMutation({
	args: {
		codeHash: v.string(),
		pollSecretHash: v.string(),
		hostname: v.string(),
		ip: v.string(),
		country: v.optional(v.string()),
		now: v.number(),
	},
	handler: async (context, args): Promise<boolean> => {
		const live = await context.db
			.query("cliLogins")
			.withIndex("by_expiresAt", (range) =>
				range.gt("expiresAt", args.now)
			)
			.take(CLI_LOGIN_LIMITS.maxLivePairings);
		if (live.length >= CLI_LOGIN_LIMITS.maxLivePairings) return false;
		const expiresAt = args.now + CLI_LOGIN_LIMITS.ttlMs;
		const id = await context.db.insert("cliLogins", {
			codeHash: args.codeHash,
			pollSecretHash: args.pollSecretHash,
			hostname: args.hostname,
			ip: args.ip,
			...(args.country !== undefined && { country: args.country }),
			createdAt: args.now,
			expiresAt,
		});
		await context.scheduler.runAt(
			expiresAt,
			internal.cli.loginInternal.deleteUnspent,
			{ id }
		);
		await context.scheduler.runAfter(
			0,
			internal.cli.loginInternal.lookupNetwork,
			{
				id,
			}
		);
		return true;
	},
});

/** The poll's read: what the row says now, and for an approved row the person who approved it. */
export const claimState = internalQuery({
	args: { pollSecretHash: v.string(), now: v.number() },
	handler: async (
		context,
		args
	): Promise<
		| { status: "pending" | "expired" | "unknown" | "denied" }
		| {
				status: "approved";
				id: Id<"cliLogins">;
				hostname: string;
				ip: string | null;
				person: { name: string; tier: Tier; authUserId: string };
		  }
	> => {
		const row = await context.db
			.query("cliLogins")
			.withIndex("by_pollSecretHash", (range) =>
				range.eq("pollSecretHash", args.pollSecretHash)
			)
			.first();
		if (row === null) return { status: "unknown" };
		const state = loginStateOf(row, args.now);
		if (state !== "approved")
			return { status: state === "used" ? "unknown" : state };
		const approverId = row.approvedBy;
		if (approverId === undefined) return { status: "unknown" };
		const person = await context.db.get(approverId);
		if (person?.authUserId === undefined) return { status: "unknown" };
		// An approval stands only while the approver is still board level.
		if (!isBoardLevel(person.tier)) return { status: "denied" };
		return {
			status: "approved",
			id: row._id,
			hostname: row.hostname,
			ip: row.ip ?? null,
			person: {
				name: displayName(person),
				tier: person.tier,
				authUserId: person.authUserId,
			},
		};
	},
});

/**
 * Spends an approved row for one minted session. Returns false when another
 * poll spent it first, it was denied, or its approver is no longer board level,
 * so the caller can drop its session.
 * On success the IP is cleared from the row, and the login email is scheduled
 * with the IP it needs: one email per minted session.
 */
export const spend = internalMutation({
	args: { id: v.id("cliLogins"), sessionId: v.string(), now: v.number() },
	handler: async (context, args): Promise<boolean> => {
		const row = await context.db.get(args.id);
		const approver = row?.approvedBy;
		if (
			row === null ||
			approver === undefined ||
			loginStateOf(row, args.now) !== "approved"
		)
			return false;
		const person = await context.db.get(approver);
		if (person?.authUserId === undefined || !isBoardLevel(person.tier))
			return false;
		await context.db.patch(row._id, {
			sessionId: args.sessionId,
			ip: undefined,
		});
		await logActivity(context, {
			kind: "cli.signed_in",
			actorId: approver,
			personId: approver,
			label: row.hostname,
			details: { type: "none" },
		});
		await context.scheduler.runAfter(
			0,
			internal.cli.loginInternal.sendLoginEmail,
			{
				id: row._id,
				at: args.now,
				...(row.ip !== undefined && { ip: row.ip }),
			}
		);
		return true;
	},
});

/** Deletes a row still unspent at its expiry. A spent row is kept for its session. */
export const deleteUnspent = internalMutation({
	args: { id: v.id("cliLogins") },
	handler: async (context, args): Promise<void> => {
		const row = await context.db.get(args.id);
		if (row !== null && row.sessionId === undefined)
			await context.db.delete(row._id);
	},
});

/** Deletes the rows a session was minted from, when the session is revoked. */
export const forgetSession = internalMutation({
	args: { sessionId: v.string() },
	handler: async (context, args): Promise<void> => {
		const rows = await context.db
			.query("cliLogins")
			.withIndex("by_sessionId", (range) =>
				range.eq("sessionId", args.sessionId)
			)
			.take(CLI_LOGIN_LIMITS.maxLivePairings);
		for (const row of rows) await context.db.delete(row._id);
	},
});

/**
 * Daily: deletes spent rows whose session no longer exists or has expired, a
 * batch at a time, handing its cursor to `jobs.run` while more rows remain.
 */
export const purgeEndedSessions = internalMutation({
	args: { cursor: v.optional(v.string()) },
	handler: async (context, args): Promise<JobResult> => {
		const now = Date.now();
		let count = 0;
		const page = await context.db
			.query("cliLogins")
			.withIndex("by_sessionId", (range) => range.gt("sessionId", ""))
			.paginate({ cursor: args.cursor ?? null, numItems: ENDED_BATCH });
		for (const row of page.page) {
			if (row.sessionId === undefined) continue;
			const session = (await context.runQuery(
				components.betterAuth.adapter.findOne,
				{
					model: "session",
					where: [{ field: "_id", value: row.sessionId }],
				}
			)) as { expiresAt: number } | null;
			const isEnded =
				session === null || new Date(session.expiresAt).getTime() < now;
			if (!isEnded) continue;
			await context.db.delete(row._id);
			count++;
		}
		return {
			count,
			...(!page.isDone && { next: { cursor: page.continueCursor } }),
		};
	},
});

/**
 * The poll's claim. Reads the row; when it is approved and unspent, mints the
 * session with the CLI mark (`userAgent` prefix) and spends the row. A lost
 * race drops the session it just made, so nothing is handed out twice. The
 * claim then ends the approver's older CLI sessions on the same hostname.
 */
export const claimSession = internalAction({
	args: { pollSecretHash: v.string(), now: v.number() },
	handler: async (context, args): Promise<ClaimResult> => {
		const state = await context.runQuery(
			internal.cli.loginInternal.claimState,
			{
				pollSecretHash: args.pollSecretHash,
				now: args.now,
			}
		);
		if (state.status !== "approved") return { status: state.status };
		const auth = await createAuth(context).$context;
		const session = await auth.internalAdapter.createSession(
			state.person.authUserId,
			false,
			{
				userAgent: CLI_USER_AGENT_PREFIX + state.hostname,
				ipAddress: state.ip ?? undefined,
			}
		);
		// oxlint-disable-next-line no-unnecessary-condition -- better-auth types createSession as non-null, but its create path returns null when a hook refuses the row
		if (!session) return { status: "unknown" };
		const didSpend = await context.runMutation(
			internal.cli.loginInternal.spend,
			{
				id: state.id,
				sessionId: session.id,
				now: args.now,
			}
		);
		if (!didSpend) {
			await auth.internalAdapter.deleteSession(session.token);
			return { status: "unknown" };
		}
		await context.runMutation(internal.cli.sessions.endSameHostSessions, {
			loginId: state.id,
			keepSessionId: session.id,
		});
		return {
			status: "paired",
			sessionToken: session.token,
			person: { name: state.person.name, tier: state.person.tier },
			expiresAt: new Date(session.expiresAt).getTime(),
		};
	},
});

/** The row and the approver's address, for the login email. */
export const loginEmailDetails = internalQuery({
	args: { id: v.id("cliLogins") },
	handler: async (context, args) => {
		const row: Doc<"cliLogins"> | null = await context.db.get(args.id);
		if (row?.approvedBy === undefined) return null;
		const person = await context.db.get(row.approvedBy);
		if (!person) return null;
		return {
			to: person.email,
			hostname: row.hostname,
			country: row.country ?? null,
			network: row.network ?? null,
		};
	},
});

const SITE_TIME = new Intl.DateTimeFormat(LOCALE, {
	timeZone: SITE_TIMEZONE,
	dateStyle: "medium",
	timeStyle: "short",
});

/** The login email, critical: a CLI signed in as this member. */
export const sendLoginEmail = internalAction({
	args: {
		id: v.id("cliLogins"),
		at: v.number(),
		ip: v.optional(v.string()),
	},
	handler: async (context, args) => {
		const details = await context.runQuery(
			internal.cli.loginInternal.loginEmailDetails,
			{ id: args.id }
		);
		if (details === null) return;
		const where = [details.network, details.country].filter(
			(part): part is string => part !== null
		);
		const { logoUrl } = emailUrls();
		const ipNote = args.ip === undefined ? "" : `(IP ${args.ip}) `;
		const { html, text } = notice({
			heading: "A CLI signed in as you",
			body: `${details.hostname} signed in as you from ${where.length > 0 ? where.join(", ") : "an unknown network"} ${ipNote}at ${SITE_TIME.format(new Date(args.at))} Zurich time. If this was not you, review your CLI sessions.`,
			ctaLabel: "Review CLI sessions",
			ctaUrl: cliSecurityUrl(),
			manageUrl: manageNotificationsUrl(),
			logoUrl,
		});
		await sendEmail(context, {
			to: details.to,
			subject: "A CLI signed in as you",
			html,
			text,
			priority: "critical",
			devLog: `[cli-login] ${details.to}`,
		});
	},
});

/** What RDAP says about an IP: its network name and its ISO country, each or null. */
type NetworkFacts = { network: string | null; country: string | null };

const NO_FACTS: NetworkFacts = { network: null, country: null };

/** The facts in an RDAP IP answer. Anything missing or malformed is null. */
function factsOf(body: unknown): NetworkFacts {
	if (typeof body !== "object" || body === null) return NO_FACTS;
	const name = "name" in body ? body.name : undefined;
	const country = "country" in body ? body.country : undefined;
	return {
		network:
			typeof name === "string" && name.trim() !== ""
				? name.trim().slice(0, NETWORK_NAME_MAX)
				: null,
		country:
			typeof country === "string" && isCountryCode(country)
				? country
				: null,
	};
}

async function fetchFacts(
	ip: string,
	signal: AbortSignal
): Promise<NetworkFacts> {
	const response = await fetch(RDAP_BASE + ip, { signal });
	if (!response.ok) return NO_FACTS;
	return factsOf(await response.json());
}

/**
 * The network name and country RDAP gives for an IP. Shared by the machine's
 * lookup and the viewer's whereami. Best effort: a timeout, a failed request or
 * a bad answer gives nulls, never an error.
 */
export async function rdapLookup(ip: string): Promise<NetworkFacts> {
	const controller = new AbortController();
	const timer = setTimeout(() => {
		controller.abort();
	}, CLI_LOGIN_LIMITS.rdapTimeoutMs);
	const facts = await ResultAsync.fromPromise(
		fetchFacts(ip, controller.signal),
		() => null
	);
	clearTimeout(timer);
	return facts.isErr() ? NO_FACTS : facts.value;
}

/** The IP's network name and country from RDAP, kept on the row. Best effort: a failed lookup leaves both unset. */
export const lookupNetwork = internalAction({
	args: { id: v.id("cliLogins") },
	handler: async (context, args): Promise<void> => {
		const ip = await context.runQuery(internal.cli.loginInternal.ipOf, {
			id: args.id,
		});
		if (ip === null || !isLookupIp(ip)) return;
		const facts = await rdapLookup(ip);
		if (facts.network === null && facts.country === null) return;
		// Best effort: a failed save leaves the facts unset.
		await ResultAsync.fromPromise(
			context.runMutation(internal.cli.loginInternal.setNetwork, {
				id: args.id,
				...(facts.network !== null && { network: facts.network }),
				...(facts.country !== null && { country: facts.country }),
			}),
			() => null
		).unwrapOr(undefined);
	},
});

export const ipOf = internalQuery({
	args: { id: v.id("cliLogins") },
	handler: async (context, args): Promise<string | null> => {
		const row = await context.db.get(args.id);
		return row?.ip ?? null;
	},
});

/** Keeps RDAP's facts on the row. The edge's country (`cf-ipcountry`) wins when the row already has one. */
export const setNetwork = internalMutation({
	args: {
		id: v.id("cliLogins"),
		network: v.optional(v.string()),
		country: v.optional(v.string()),
	},
	handler: async (context, args): Promise<void> => {
		const row = await context.db.get(args.id);
		if (row === null) return;
		await context.db.patch(row._id, {
			...(args.network !== undefined && { network: args.network }),
			...(args.country !== undefined &&
				row.country === undefined && { country: args.country }),
		});
	},
});
