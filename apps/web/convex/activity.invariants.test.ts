// @vitest-environment node
// apps/web/convex/activity.invariants.test.ts
//
// Static coverage invariant for the central activity log: every writer (a
// public mutation, a public action, an HTTP route, a cron target) must reach
// `logActivity`, directly, through a helper, or through an internal function it
// runs or schedules. A writer that does not reach it must be on NOT_LOGGED with
// the reason the spec gives. Reads the convex/ source off disk (hence node) and
// shares its scanning machinery with security.invariants.test.ts.
//
// Residual risk: helpers and internal functions are matched by name, not by
// binding. A call to a same-named identifier in the same file (or an imported
// name) counts as reaching the log when that helper reaches it, so a name
// collision can hide a gap. The self-checks pin the matching rules, not every
// name in the tree. Routes built by a wrapper (`chatRoute`, a dynamic path) are
// not checked as routes: each call site of the wrapper is its own writer.
import { describe, expect, it } from "vitest";

import {
	convexSources,
	codeOf,
	scrub,
	type Sources,
} from "../test-stubs/convexSources.ts";
import {
	callText,
	doesReach,
	escapeRegExp,
	lineOf,
	publicFunctions,
	reachIndex,
} from "../test-stubs/sourceScan.ts";

import { CHAIN_METHODS } from "./lib/functionBuilders.ts";

// ---------------------------------------------------------------------------
// Rule data
// ---------------------------------------------------------------------------

/**
 * Writers that do not log, each with its reason (spec: "Not logged"). Keys are
 * `file:export`, `file:route <METHOD> <path>` for an inline HTTP route,
 * `file:<wrapper> <name>` for a call site of a route wrapper, or
 * `file:cron <job name>` for a cron target. An entry that no longer names a
 * writer, or that now reaches logActivity, fails the stale-entry check.
 */
const NOT_LOGGED: Record<string, string> = {
	"people.ts:setLastPath": "personal UI state",
	"appViews.ts:recordView": "anonymous view counts",
	"notify/inbox.ts:markRead": "personal UI state",
	"notify/inbox.ts:markAllRead": "personal UI state",
	"notify/prefs.ts:set": "personal preference",
	"notify/subscriptions.ts:subscribe": "device registration",
	"notify/subscriptions.ts:unsubscribe": "device registration",
	"onboarding.ts:setDoorsIntroSeen": "personal UI state",
	"events.ts:generateEventPictureUploadUrl": "upload plumbing",
	"events.ts:discardEventPictureUpload": "upload plumbing",
	"tv.ts:generateUploadUrl": "upload plumbing",
	"tv.ts:discardUpload": "upload plumbing",
	"doorActions.ts:doorPosition": "read",
	"doorHealth.ts:doorHealth": "read",
	"agreements.ts:previewAgreement": "read",
	"agreements.ts:verifyAgreement": "read",
	"websiteAnalytics.ts:refresh": "analytics cache",
	"http.ts:route GET PRESENCE_PATH": "high-frequency telemetry",
	"http.ts:route POST OCCUPANCY_WEBHOOK_PATH": "high-frequency telemetry",
	"http.ts:route GET WEBSITE_EVENTS_PATH": "high-frequency telemetry",
	"http.ts:route POST TV_PATHS.pairStart":
		"anonymous device, no actor; the pairing is logged when the TV claims it (tv.device_paired)",
	"http.ts:route GET TV_PATHS.manifest": "read",
	"http.ts:route GET LEGACY_STATS_PATH": "read",
	"http.ts:route GET MIRROR_NAMES_PATH": "read",
	"http.ts:route GET TV_PATHS.slide": "read",
	"http.ts:route GET TV_PATHS.pack": "read",
	"http.ts:route GET TV_PATHS.schedule": "read",
	"http.ts:route OPTIONS TV_PATHS.pairStart": "CORS preflight",
	"http.ts:route OPTIONS TV_PATHS.pairPoll": "CORS preflight",
	"http.ts:route OPTIONS TV_PATHS.manifest": "CORS preflight",
	"http.ts:route OPTIONS TV_PATHS.slide": "CORS preflight",
	"http.ts:route OPTIONS TV_PATHS.pack": "CORS preflight",
	"http.ts:route OPTIONS TV_PATHS.schedule": "CORS preflight",
	"http.ts:chatRoute heartbeat": "telemetry: the chat bot's heartbeat",
	"http.ts:route POST CHAT_PATHS.picture":
		"the chat bot's picture for a pending event: stored and attached to a suggestion no one has decided; the suggestion is logged when it is decided",
	"tv.ts:approvePairing":
		"records approvedBy on the pairing; logged at claim as tv.device_paired",
	"crons.ts:cron poll door lock status": "high-frequency telemetry",
	"crons.ts:cron poll occupancy counter": "high-frequency telemetry",
	"crons.ts:cron poll weather": "high-frequency telemetry",
	"crons.ts:cron reset occupancy for the new day":
		"occupancy counter telemetry",
	"crons.ts:cron check the chat bot heartbeat": "high-frequency telemetry",
	"crons.ts:cron recheck link verdicts":
		"link-safety cache, no person's action",
	"crons.ts:cron purge old email quota counters": "email quota purge",
	"crons.ts:cron purge notification history older than 90 days":
		"notification inbox purge",
	"crons.ts:cron purge view hits and old view counts": "app view purge",
	"crons.ts:cron prepare view salts": "view salts",
	"crons.ts:cron rebuild view snapshots": "view snapshots",
	"crons.ts:cron tell the community about perks ending in a week":
		"perk reminders",
	"crons.ts:cron remind contacts about pending perk requests":
		"weekly pending perk request reminders",
	"crons.ts:cron send the daily notification digest": "notification digest",
	"crons.ts:cron reconcile event slides on the TV":
		"TV event-slide reconcile",
	"crons.ts:cron reconcile chat slides on the TV":
		"TV chat-slide reconcile; the approval is logged (chatSuggestion.approved)",
	"cli/approvals.ts:request":
		"a CLI asks for approval: nothing shared changes yet; the board's decision is logged (cli.command_approved, cli.command_denied)",
	"http.ts:route POST CLI_LOGIN_PATHS.start":
		"unauthenticated: the caller has no identity yet and nothing changes; the login is logged when a board member decides it (cli.login_approved, cli.login_denied)",
	"http.ts:route GET CLI_LOGIN_PATHS.whereami": "read",
	"crons.ts:cron purge expired CLI approval requests":
		"housekeeping: deletes requests a week past expiry",
	"crons.ts:cron purge CLI login rows whose session has ended":
		"housekeeping: deletes spent login rows whose session has ended",
};

/** The predicate: a writer's text that matches this reaches the activity log. */
const LOG_CALL = /\blogActivity\(/;

/** A chain method (`.asMutation(`) maps back to its Convex kind. */
const KIND_OF_CHAIN_METHOD = new Map<string, string>(
	Object.entries(CHAIN_METHODS).map(([kind, method]) => [method, kind])
);

/** The builder that makes a public function: its first chain method (or the
 *  raw `httpAction`). An HTTP route's text starts at the `(` after
 *  `httpAction`, so routes are classed from `publicFunctions`' `route` field. */
const BUILDER_KIND = new RegExp(
	String.raw`(?:^|\.)\s*(query|mutation|action|httpAction|${Object.values(CHAIN_METHODS).join("|")})\s*\(`
);

/** The Convex kind a writer's builder text names: "query", "mutation",
 *  "action" or "httpAction". Undefined when the text names no builder. */
function builderKind(text: string): string | undefined {
	const match = BUILDER_KIND.exec(text);
	if (match === null) return undefined;
	const [, name] = match;
	return KIND_OF_CHAIN_METHOD.get(name) ?? name;
}

/** A route path that is a lookup (`CHAT_PATHS[route]`): the route is built by a
 *  wrapper, so the wrapper's call sites are the writers. */
const DYNAMIC_PATH = /\[[^[\]]*\]$/;

const CRON_CALL = /\bcrons\.(?:daily|hourly|weekly|monthly|interval|cron)\(/g;

// ---------------------------------------------------------------------------
// Writers
// ---------------------------------------------------------------------------

type Writer = { file: string; key: string; text: string };

/** The call sites of a route wrapper (`chatRoute("name", …)`), each keyed
 *  `file:wrapper name`. Matched on strings-kept source so the name reads. */
function wrapperCalls(
	sources: Sources,
	file: string,
	wrapper: string
): Writer[] {
	const source = sources.get(file);
	if (source === undefined) return [];
	const out: Writer[] = [];
	const pattern = new RegExp(
		String.raw`\b${escapeRegExp(wrapper)}\(\s*"([^"]*)"`,
		"g"
	);
	const code = codeOf(source);
	for (const match of scrub(source, true).matchAll(pattern)) {
		out.push({
			file,
			key: `${file}:${wrapper} ${match[1]}`,
			text: callText(file, code, match.index + wrapper.length),
		});
	}
	return out;
}

/** Public mutations, actions, exported `httpAction`s and inline routes, keyed
 *  as in NOT_LOGGED. A dynamic-path route is replaced by its wrapper's call
 *  sites (or kept, keyed as a route, when the wrapper has none). */
function publicWriters(sources: Sources): Writer[] {
	const out = new Map<string, Writer>();
	for (const publicFunction of publicFunctions(sources)) {
		const { file, text, route, method, wrapper } = publicFunction;
		if (route !== undefined) {
			if (!DYNAMIC_PATH.test(route)) {
				const key = `${file}:route ${method ?? "?"} ${route}`;
				out.set(key, { file, key, text });
				continue;
			}
			const calls = wrapper ? wrapperCalls(sources, file, wrapper) : [];
			if (calls.length === 0) {
				const key = `${file}:route ${method ?? "?"} ${route}`;
				out.set(key, { file, key, text });
			}
			for (const call of calls) out.set(call.key, call);
			continue;
		}
		const kind = builderKind(text);
		if (kind === "mutation" || kind === "action" || kind === "httpAction")
			out.set(publicFunction.key, {
				file,
				key: publicFunction.key,
				text,
			});
	}
	return [...out.values()];
}

/** Cron targets: the whole `crons.daily(...)` call, keyed by its job name, so
 *  an `internal.x.y` target named in it is checked for reaching the log. */
function cronWriters(sources: Sources): Writer[] {
	const out: Writer[] = [];
	for (const [file, source] of sources) {
		const code = codeOf(source);
		for (const match of code.matchAll(CRON_CALL)) {
			const open = match.index + match[0].length - 1;
			const name = /^\(\s*"([^"]*)"/.exec(source.slice(open))?.[1];
			const label = name ?? `line ${String(lineOf(code, match.index))}`;
			out.push({
				file,
				key: `${file}:cron ${label}`,
				text: callText(file, code, open),
			});
		}
	}
	return out;
}

function writers(sources: Sources): Writer[] {
	return [...publicWriters(sources), ...cronWriters(sources)];
}

/** Writer keys whose text reaches no logActivity call, in source order. */
function unloggedWriters(sources: Sources): string[] {
	const index = reachIndex(sources, LOG_CALL);
	return writers(sources)
		.filter((writer) => !doesReach(writer.file, writer.text, index))
		.map((writer) => writer.key);
}

/**
 * NOT_LOGGED keys that name no writer, or that now reach the log. A writer
 * that passes a shared deps object reaches the log through every function it
 * carries, so keep such objects to the functions a route really uses.
 */
function staleExclusions(
	sources: Sources,
	exclusions: Record<string, string>
): string[] {
	const keys = new Set(writers(sources).map((writer) => writer.key));
	const unlogged = unloggedWriters(sources);
	return Object.keys(exclusions).filter(
		(key) => !keys.has(key) || !unlogged.includes(key)
	);
}

// ---------------------------------------------------------------------------
// Invariant
// ---------------------------------------------------------------------------

describe("activity log invariants (convex/)", () => {
	const sources = convexSources();

	it("reads the writers: public mutations, actions, routes and crons", () => {
		const keys = writers(sources).map((writer) => writer.key);
		expect(keys).toContain("people.ts:setLastPath");
		expect(keys).toContain("http.ts:route POST TV_PATHS.pairPoll");
		expect(keys).toContain("http.ts:chatRoute suggestions");
		expect(keys.some((key) => key.includes(":cron "))).toBe(true);
	});

	it("every writer logs an activity entry or is listed as not logged", () => {
		const unlogged = unloggedWriters(sources);
		const missing = unlogged.filter((key) => !(key in NOT_LOGGED));
		expect(
			missing,
			missing
				.map(
					(key) =>
						`${key}: call logActivity in the writer (directly, through a helper, or through an internal function it runs or schedules); or, if the spec says it is not logged, add it to NOT_LOGGED with its reason`
				)
				.join("\n")
		).toEqual([]);
	});

	it("every NOT_LOGGED entry still names a writer that does not log", () => {
		const stale = staleExclusions(sources, NOT_LOGGED);
		expect(
			stale,
			stale
				.map(
					(key) =>
						`${key}: no longer a writer, or now reaches logActivity; remove its NOT_LOGGED entry`
				)
				.join("\n")
		).toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// Self-checks: the rule must go red on a planted gap and stay quiet otherwise
// ---------------------------------------------------------------------------

describe("activity log invariants self-checks", () => {
	it("flags the one writer that does not log and nothing else", () => {
		const sample = new Map([
			[
				"sample.ts",
				[
					`export const logs = mutation({ args: {}, handler: async (ctx) => { await logActivity(ctx, {}); } });`,
					`export const quiet = mutation({ args: {}, handler: async (ctx) => ctx.db.patch("x", {}) });`,
					`export const reads = query({ args: {}, handler: async (ctx) => ctx.db.get("x") });`,
				].join("\n"),
			],
		]);
		expect(unloggedWriters(sample)).toEqual(["sample.ts:quiet"]);
	});

	it("accepts a log through a helper, an internal function and a cron", () => {
		const sample = new Map([
			[
				"sample.ts",
				[
					`function record(ctx) { return logActivity(ctx, {}); }`,
					`export const viaHelper = mutation({ args: {}, handler: async (ctx) => record(ctx) });`,
					`export const viaInternal = action({ args: {}, handler: async (ctx) => ctx.runMutation(internal.sample.write, {}) });`,
					`export const write = internalMutation({ args: {}, handler: async (ctx) => { await logActivity(ctx, {}); } });`,
					`export const dropped = mutation({ args: {}, handler: async (ctx) => ctx.scheduler.runAfter(0, internal.sample.dropOnly, {}) });`,
					`export const dropOnly = internalMutation({ args: {}, handler: async (ctx) => ctx.db.delete("x") });`,
				].join("\n"),
			],
			[
				"crons.ts",
				[
					`crons.daily("write the log", { hourUTC: 1, minuteUTC: 0 }, internal.sample.write, {});`,
					`crons.daily("drop only", { hourUTC: 1, minuteUTC: 5 }, internal.sample.dropOnly, {});`,
				].join("\n"),
			],
		]);
		expect(unloggedWriters(sample).sort()).toEqual([
			"crons.ts:cron drop only",
			"sample.ts:dropped",
		]);
	});

	it("treats an exported httpAction as a writer", () => {
		const sample = new Map([
			[
				"sample.ts",
				[
					`export const hook = httpAction(async () => new Response("ok"));`,
					`export const logHook = httpAction(async (ctx) => { await logActivity(ctx, {}); return new Response("ok"); });`,
				].join("\n"),
			],
		]);
		expect(unloggedWriters(sample)).toEqual(["sample.ts:hook"]);
	});

	it("reads a chain-form writer (can(...).the(...).asMutation) as a writer", () => {
		const sample = new Map([
			[
				"sample.ts",
				`export const chained = can("manage").the("X").asMutation({ args: {}, handler: async (ctx) => ctx.db.patch("x", {}) });`,
			],
		]);
		expect(unloggedWriters(sample)).toEqual(["sample.ts:chained"]);
	});

	it("checks each call site of a route wrapper, not the wrapper's dynamic route", () => {
		const sample = new Map([
			[
				"sample.ts",
				`export const write = internalMutation({ args: {}, handler: async (ctx) => { await logActivity(ctx, {}); } });`,
			],
			[
				"http.ts",
				[
					`function wrap(name, apply) { http.route({ path: PATHS[name], method: "POST", handler: httpAction(async (ctx) => apply(ctx)) }); }`,
					`wrap("good", async (ctx) => ctx.runMutation(internal.sample.write, {}));`,
					`wrap("bad", async (ctx) => ctx.db.delete("x"));`,
				].join("\n"),
			],
		]);
		expect(unloggedWriters(sample)).toEqual(["http.ts:wrap bad"]);
	});

	it("keys a route with no method as ?", () => {
		const sample = new Map([
			[
				"http.ts",
				`http.route({ path: PATH_A, method: "POST", handler: httpAction(async () => new Response("ok")) });\nhttp.route({ path: PATH_B, handler: httpAction(async () => new Response("ok")) });`,
			],
		]);
		expect(unloggedWriters(sample).sort()).toEqual([
			"http.ts:route ? PATH_B",
			"http.ts:route POST PATH_A",
		]);
	});

	it("keys an httpAction outside its route's call as ?", () => {
		const sample = new Map([
			[
				"http.ts",
				[
					`http.route({ path: PATH_A, method: "POST", handler: handlerA });`,
					`const handlerA = httpAction(async () => new Response("ok"));`,
				].join("\n"),
			],
		]);
		expect(unloggedWriters(sample)).toEqual(["http.ts:route ? PATH_A"]);
	});

	it("reports a NOT_LOGGED entry that names no writer or now logs", () => {
		const sample = new Map([
			[
				"sample.ts",
				[
					`export const logs = mutation({ args: {}, handler: async (ctx) => { await logActivity(ctx, {}); } });`,
					`export const quiet = mutation({ args: {}, handler: async (ctx) => ctx.db.patch("x", {}) });`,
				].join("\n"),
			],
		]);
		expect(
			staleExclusions(sample, {
				"sample.ts:quiet": "still unlogged",
				"sample.ts:logs": "now logs",
				"sample.ts:gone": "removed",
			})
		).toEqual(["sample.ts:logs", "sample.ts:gone"]);
	});
});
