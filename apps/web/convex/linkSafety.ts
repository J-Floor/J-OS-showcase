import { v } from "convex/values";
import { ResultAsync } from "neverthrow";

import { internal } from "./_generated/api";
import {
	internalAction,
	internalQuery,
	type ActionCtx,
} from "./_generated/server";
import { errorName } from "./lib/errors/caught.ts";
import { can, internalMutation } from "./lib/functions.ts";
import type { JobResult } from "./lib/jobRun.ts";
import { verdictFor } from "./lib/linkVerdicts.ts";
import { refuse } from "./lib/result.ts";

const SAFE_BROWSING_ENDPOINT =
	"https://safebrowsing.googleapis.com/v4/threatMatches:find";
const THREAT_TYPES = [
	"MALWARE",
	"SOCIAL_ENGINEERING",
	"UNWANTED_SOFTWARE",
	"POTENTIALLY_HARMFUL_APPLICATION",
];
const ONE_MINUTE = 60_000;
const FIVE_MINUTES = 300_000;
const THIRTY_MINUTES = 1_800_000;
const RETRY_DELAYS_MS = [ONE_MINUTE, FIVE_MINUTES, THIRTY_MINUTES];
const SEVEN_DAYS = 604_800_000;
const RECHECK_BATCH = 500;
const MAX_FLAGGED_LOOKUP = 50;

/** The flagged ones among these URLs, with their threat type. A URL that is
 *  clean, unchecked or unknown is absent. */
export const flagged = can("view")
	.the("App")
	.viaCli({
		command: "links.flagged",
		entity: "link",
		done: "listed",
		action: "list",
		target: "none",
		describe:
			"Return which of the given URLs the link-safety check has flagged, with the threat type.",
		whenToUse:
			"Use when a member reports a suspicious link in an email, WhatsApp or a form, or the board asks which shared links are flagged. Clean or unchecked links are not returned.",
	})
	.asQuery({
		args: { urls: v.array(v.string()) },
		handler: async (context, { urls }): Promise<Record<string, string>> => {
			if (urls.length > MAX_FLAGGED_LOOKUP)
				refuse({ type: "TooManyLinks" });
			const out: Record<string, string> = {};
			for (const url of urls) {
				const row = await verdictFor(context.db, url);
				if (row?.threat) out[url] = row.threat;
			}
			return out;
		},
	});

/** Whether this URL still has a verdict row (nothing refers to it once it is gone). */
export const verdictExists = internalQuery({
	args: { url: v.string() },
	handler: async (context, { url }) =>
		(await verdictFor(context.db, url)) !== null,
});

/** Write verdicts for rows that still exist. */
export const recordVerdicts = internalMutation({
	args: {
		results: v.array(
			v.object({ url: v.string(), threat: v.optional(v.string()) })
		),
		checkedAt: v.number(),
	},
	handler: async (context, { results, checkedAt }) => {
		for (const { url, threat } of results) {
			const row = await verdictFor(context.db, url);
			if (row) await context.db.patch(row._id, { threat, checkedAt });
		}
	},
});

type SafeBrowsingResponse = {
	matches?: { threatType?: string; threat?: { url?: unknown } }[];
};

/** The API's answer for these URLs, or null when the request failed (logged). */
async function fetchThreatMatches(
	urls: string[],
	key: string
): Promise<SafeBrowsingResponse | null> {
	const response = await ResultAsync.fromThrowable(
		() =>
			fetch(SAFE_BROWSING_ENDPOINT, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"X-Goog-Api-Key": key,
				},
				body: JSON.stringify({
					client: { clientId: "j-os", clientVersion: "1" },
					threatInfo: {
						threatTypes: THREAT_TYPES,
						platformTypes: ["ANY_PLATFORM"],
						threatEntryTypes: ["URL"],
						threatEntries: urls.map((url) => ({ url })),
					},
				}),
			}),
		errorName
	)();
	if (response.isErr()) return logRequestFailed(response.error);
	if (!response.value.ok) {
		// oxlint-disable-next-line eslint/no-console -- surface API failures in the Convex logs
		console.error(
			`[linkSafety] Safe Browsing returned ${String(response.value.status)}`
		);
		return null;
	}
	const data = await ResultAsync.fromPromise(
		response.value.json() as Promise<SafeBrowsingResponse>,
		errorName
	);
	return data.isErr() ? logRequestFailed(data.error) : data.value;
}

function logRequestFailed(name: string): null {
	// oxlint-disable-next-line eslint/no-console -- surface API failures in the Convex logs
	console.error(`[linkSafety] Safe Browsing request failed: ${name}`);
	return null;
}

function threatsByUrl(data: SafeBrowsingResponse): Map<string, string> {
	const threats = new Map<string, string>();
	const matches = data.matches ?? [];
	for (const match of matches) {
		const url = match.threat?.url;
		if (typeof url === "string" && typeof match.threatType === "string") {
			threats.set(url, match.threatType);
		}
	}
	return threats;
}

/** Ask Google about these URLs and record the answers. False when there is no key or the API failed (logged). */
async function checkUrls(context: ActionCtx, urls: string[]): Promise<boolean> {
	const key = process.env.SAFE_BROWSING_API_KEY;
	if (!key) {
		// oxlint-disable-next-line eslint/no-console -- deployment misconfiguration, surface in the Convex logs
		console.warn(
			"[linkSafety] SAFE_BROWSING_API_KEY not set; links unchecked"
		);
		return false;
	}
	const data = await fetchThreatMatches(urls, key);
	if (data === null) return false;
	const threats = threatsByUrl(data);
	await context.runMutation(internal.linkSafety.recordVerdicts, {
		results: urls.map((url) => {
			const threat = threats.get(url) ?? threats.get(`${url}/`);
			return { url, ...(threat !== undefined && { threat }) };
		}),
		checkedAt: Date.now(),
	});
	return true;
}

/**
 * Check one URL. An API failure retries after 1, 5 and 30 minutes; without a
 * key nothing is retried (the weekly recheck picks the row up once a key is set).
 */
export const check = internalAction({
	args: { url: v.string(), attempt: v.optional(v.number()) },
	handler: async (context, { url, attempt = 0 }) => {
		const hasRow = await context.runQuery(
			internal.linkSafety.verdictExists,
			{
				url,
			}
		);
		if (!hasRow) return;
		const isDone = await checkUrls(context, [url]);
		const delay = RETRY_DELAYS_MS.at(attempt);
		const isRetryable =
			!isDone &&
			!!process.env.SAFE_BROWSING_API_KEY &&
			delay !== undefined;
		if (!isRetryable) return;
		const isStillThere = await context.runQuery(
			internal.linkSafety.verdictExists,
			{ url }
		);
		if (isStillThere)
			await context.scheduler.runAfter(delay, internal.linkSafety.check, {
				url,
				attempt: attempt + 1,
			});
	},
});

/** Pending rows and rows older than a week, one batch. */
export const staleUrls = internalQuery({
	args: {},
	handler: async (context) => {
		const cutoff = Date.now() - SEVEN_DAYS;
		const pending = await context.db
			.query("linkVerdicts")
			.withIndex("by_checkedAt", (range) =>
				range.eq("checkedAt", undefined)
			)
			.take(RECHECK_BATCH);
		const old = await context.db
			.query("linkVerdicts")
			.withIndex("by_checkedAt", (range) =>
				range.gt("checkedAt", 0).lt("checkedAt", cutoff)
			)
			.take(RECHECK_BATCH - pending.length);
		return [...pending, ...old].map((row) => row.url);
	},
});

/** Weekly: re-ask Google about every stale or unchecked URL, one batch per run, chained while batches are full. */
export const recheckStale = internalAction({
	args: {},
	handler: async (context): Promise<JobResult> => {
		const urls = await context.runQuery(internal.linkSafety.staleUrls, {});
		if (urls.length === 0) return { count: 0 };
		const isDone = await checkUrls(context, urls);
		if (!isDone)
			return process.env.SAFE_BROWSING_API_KEY
				? { failed: "unreachable" }
				: { skipped: true };
		return {
			count: urls.length,
			...(urls.length === RECHECK_BATCH && { next: {} }),
		};
	},
});
