/* oxlint-disable eslint/max-lines -- the one list of HTTP routes; what each route does lives in lib/ */
import { httpRouter } from "convex/server";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { httpAction } from "./_generated/server";
import { authComponent, createAuth } from "./auth.ts";
import { rdapLookup } from "./cli/loginInternal.ts";
import { cliLoginUrl, siteUrl } from "./emails/urls.ts";
import { CHAT_PATHS } from "./lib/chat/constants.ts";
import { handleChatFeedbackGet, handleChatPost } from "./lib/chat/http.ts";
import { handlePicturePost } from "./lib/chat/pictureHttp.ts";
import { pictureRouteDeps } from "./lib/chat/pictureRoute.ts";
import { parseBatch, parseHeartbeat } from "./lib/chat/suggestion.ts";
import {
	CLI_LOGIN_HEADERS,
	CLI_LOGIN_LIMITS,
	CLI_LOGIN_PATHS,
	countryOf,
	hostnameOf,
	isLookupIp,
	whereamiResponse,
} from "./lib/cliLoginPaths.ts";
import { HEX_RADIX } from "./lib/constants.ts";
import {
	expandV6Groups,
	PRESENCE_PATH,
	presenceHttpResponse,
} from "./lib/doorPresence.ts";
import { LEGACY_STATS_PATH } from "./lib/legacyStats.ts";
import { MIRROR_NAMES_PATH, mirrorNamesResponse } from "./lib/mirrorNames.ts";
import {
	HTTP_OK,
	OCCUPANCY_WEBHOOK_PATH,
	readWebhook,
} from "./lib/occupancy/webhook.ts";
import { occupancyProvider } from "./lib/occupancyProviderEnv.ts";
import {
	callerIp,
	HTTP_STATUS,
	jsonResponse,
	type PairingPollDeps,
	type PairingStartDeps,
	pollPairingResponse,
	startPairingResponse,
} from "./lib/pairing/http.ts";
import { rateLimiter } from "./lib/rateLimit.ts";
import { tokenAccess } from "./lib/secret.ts";
import { TV_LIMITS, TV_PATHS } from "./lib/tv/constants.ts";
import {
	type DeviceDeps,
	manifestResponse,
	packResponse,
	preflightResponse,
	scheduleResponse,
	slideResponse,
	tvClaim,
	tvHeaders,
} from "./lib/tv/http.ts";
import {
	WEBSITE_EVENTS_PATH,
	websiteEventsResponse,
} from "./lib/websiteEvents.ts";

const http = httpRouter();

authComponent.registerRoutes(http, createAuth, { cors: true });

/**
 * App-unlock presence oracle. Unauthenticated on purpose: it proves WHERE the
 * request comes from, not WHO sent it (`doorActions.unlockDoor` checks who).
 *
 * A thin wrapper over `presenceHttpResponse` (see `lib/doorPresence.ts`),
 * which is exercised directly in tests — this route just supplies the real
 * request and env.
 */
http.route({
	path: PRESENCE_PATH,
	method: "GET",
	handler: httpAction((_context, request) =>
		presenceHttpResponse(
			request,
			{
				buildingIp: process.env.DOOR_BUILDING_IP,
				secret: process.env.DOOR_PRESENCE_SECRET,
				siteUrl: process.env.SITE_URL,
				ipCheck: process.env.DOOR_PRESENCE_IP_CHECK,
			},
			Date.now()
		)
	),
});

/**
 * Counter webhook. Unauthenticated as a user on purpose: the counter is not a
 * person. It must carry the shared secret (`lib/occupancy/webhook.ts`); with
 * no push-capable counter installed it answers 404.
 */
http.route({
	path: OCCUPANCY_WEBHOOK_PATH,
	method: "POST",
	handler: httpAction(async (context, request) => {
		const outcome = await readWebhook(request, {
			provider: occupancyProvider(),
			secret: process.env.OCCUPANCY_WEBHOOK_SECRET,
		});
		if (outcome.status === HTTP_OK)
			await context.runMutation(internal.occupancy.applyUpdates, {
				updates: outcome.updates,
				at: Date.now(),
			});
		return new Response(null, { status: outcome.status });
	}),
});

/**
 * Build counts for the weekly CI job. Unauthenticated as a user on purpose:
 * CI is not a person. It must carry the bearer token
 * (`LEGACY_STATS_TOKEN`); with no token configured the route answers 404.
 */
http.route({
	path: LEGACY_STATS_PATH,
	method: "GET",
	handler: httpAction(async (context, request) => {
		const access = await tokenAccess(
			request.headers.get("authorization"),
			process.env.LEGACY_STATS_TOKEN
		);
		if (access === "not found") return new Response(null, { status: 404 });
		if (access === "unauthorized")
			return new Response(null, { status: 401 });
		return Response.json(
			await context.runQuery(internal.appViews.legacyStats, {})
		);
	}),
});

/**
 * Everyone's names as hashes, for the job that publishes the public mirror: it
 * refuses to publish a file that holds one. Unauthenticated as a user on
 * purpose: CI is not a person. It must carry the bearer token
 * (`MIRROR_NAMES_TOKEN`); with no token configured the route answers 404.
 */
http.route({
	path: MIRROR_NAMES_PATH,
	method: "GET",
	handler: httpAction((context, request) =>
		mirrorNamesResponse(request, {
			token: process.env.MIRROR_NAMES_TOKEN,
			people: () => context.runQuery(internal.mirrorNames.everyone, {}),
		})
	),
});

type HttpContext = Parameters<Parameters<typeof httpAction>[0]>[0];

/**
 * A chat bot route. Unauthenticated as a user on purpose: the chat bot is not
 * a person. It must carry the shared secret; with no secret configured it
 * answers 404.
 */
function chatRoute<Value>(
	route: keyof typeof CHAT_PATHS,
	parse: (value: unknown) => Value | null,
	apply: (context: HttpContext, value: Value) => Promise<unknown>
) {
	http.route({
		path: CHAT_PATHS[route],
		method: "POST",
		handler: httpAction(async (context, request) =>
			handleChatPost(request, {
				secret: process.env.CHAT_INGEST_SECRET,
				limit: () =>
					rateLimiter
						.limit(context, "chatIngest")
						.then(({ ok }) => ok),
				parse,
				apply: (value) => apply(context, value),
			})
		),
	});
}

chatRoute("suggestions", parseBatch, async (context, batch) => {
	// The count only: a skipped suggestion may quote the chat text.
	if (batch.skipped > 0)
		// oxlint-disable-next-line eslint/no-console -- the operator reads skipped suggestions in the Convex logs
		console.warn(
			`[chat-ingest] skipped ${String(batch.skipped)} invalid suggestion(s)`
		);
	await context.runMutation(internal.chatIngest.upsertSuggestions, {
		suggestions: batch.suggestions,
		now: Date.now(),
	});
});
chatRoute("heartbeat", parseHeartbeat, (context, heartbeat) =>
	context.runMutation(internal.chatIngest.recordHeartbeat, {
		heartbeat,
		now: Date.now(),
	})
);

/** The chat bot's picture for a pending event: the same gate as the other chat routes, then the image is stored and attached. */
http.route({
	path: CHAT_PATHS.picture,
	method: "POST",
	handler: httpAction((context, request) =>
		handlePicturePost(
			request,
			pictureRouteDeps(context, process.env.CHAT_INGEST_SECRET)
		)
	),
});

/** Board feedback pull for chat-ingest nightly calibration: same chatGate bearer auth + rate limit, bounded JSON. */
http.route({
	path: CHAT_PATHS.feedback,
	method: "GET",
	handler: httpAction((context, request) =>
		handleChatFeedbackGet(request, {
			secret: process.env.CHAT_INGEST_SECRET,
			limit: () =>
				rateLimiter.limit(context, "chatIngest").then(({ ok }) => ok),
			load: (since) =>
				context.runQuery(internal.chatIngest.readFeedback, { since }),
		})
	),
});

/** The pairing start handler's dependencies, bound to one request's Convex context. */
function pairStartDeps(context: HttpContext): PairingStartDeps<unknown> {
	return {
		limit: (key) =>
			rateLimiter
				.limit(context, "tvPairStart", { key })
				.then(({ ok }) => ok),
		start: (hashes, _extra, now) =>
			context.runMutation(internal.tvInternal.startPairing, {
				...hashes,
				now,
			}),
		now: Date.now,
		ttlMs: TV_LIMITS.pairingTtlMs,
		headers: tvHeaders(),
	};
}

/** The pairing poll handler's dependencies. The device token is made in `tvClaim`, and only its hash is stored. */
function pairPollDeps(context: HttpContext): PairingPollDeps {
	return {
		limit: (key) =>
			rateLimiter
				.limit(context, "tvPairPoll", { key })
				.then(({ ok }) => ok),
		claim: tvClaim((args) =>
			context.runMutation(internal.tvInternal.claimPairing, args)
		),
		now: Date.now,
		headers: tvHeaders(),
	};
}

/**
 * TV pairing. Unauthenticated on purpose: a TV has no identity yet. Start
 * returns two random secrets (IP rate-limited, live rows capped) and grants
 * nothing until a signed-in board member approves; poll is authorised by the
 * 256-bit poll secret and hands the device token over once.
 */
http.route({
	path: TV_PATHS.pairStart,
	method: "POST",
	handler: httpAction((context, request) =>
		startPairingResponse(request, {}, pairStartDeps(context))
	),
});
http.route({
	path: TV_PATHS.pairStart,
	method: "OPTIONS",
	handler: httpAction(() => Promise.resolve(preflightResponse())),
});
http.route({
	path: TV_PATHS.pairPoll,
	method: "POST",
	handler: httpAction((context, request) =>
		pollPairingResponse(request, pairPollDeps(context))
	),
});
http.route({
	path: TV_PATHS.pairPoll,
	method: "OPTIONS",
	handler: httpAction(() => Promise.resolve(preflightResponse())),
});

/** The device handlers' dependencies, bound to one request's Convex context. */
function deviceDeps(context: HttpContext): DeviceDeps {
	return {
		authenticate: (tokenHash) =>
			context.runMutation(internal.tvInternal.authenticateDevice, {
				tokenHash,
				now: Date.now(),
			}),
		limit: (name, key) =>
			rateLimiter.limit(context, name, { key }).then(({ ok }) => ok),
		manifest: () => context.runQuery(internal.tvInternal.manifest, {}),
		pack: () => context.runQuery(internal.tvInternal.packFile, {}),
		schedule: (tokenHash) =>
			context.runQuery(internal.tvInternal.deviceSchedule, { tokenHash }),
		content: (id) =>
			context.runQuery(internal.tvInternal.slideContent, { id }),
		getBlob: (fileId) => context.storage.get(fileId as Id<"_storage">),
	};
}

/**
 * TV playback. Authorised by the hashed device token (an unknown, revoked or
 * missing token gets one identical 401); read-only. CORS is open because auth
 * is a header and no cookie is read.
 */
http.route({
	path: TV_PATHS.manifest,
	method: "GET",
	handler: httpAction((context, request) =>
		manifestResponse(request, deviceDeps(context))
	),
});
http.route({
	path: TV_PATHS.manifest,
	method: "OPTIONS",
	handler: httpAction(() => Promise.resolve(preflightResponse())),
});
http.route({
	path: TV_PATHS.slide,
	method: "GET",
	handler: httpAction((context, request) =>
		slideResponse(request, deviceDeps(context))
	),
});
http.route({
	path: TV_PATHS.slide,
	method: "OPTIONS",
	handler: httpAction(() => Promise.resolve(preflightResponse())),
});
http.route({
	path: TV_PATHS.pack,
	method: "GET",
	handler: httpAction((context, request) =>
		packResponse(request, deviceDeps(context))
	),
});
http.route({
	path: TV_PATHS.pack,
	method: "OPTIONS",
	handler: httpAction(() => Promise.resolve(preflightResponse())),
});
http.route({
	path: TV_PATHS.schedule,
	method: "GET",
	handler: httpAction((context, request) =>
		scheduleResponse(request, deviceDeps(context))
	),
});
http.route({
	path: TV_PATHS.schedule,
	method: "OPTIONS",
	handler: httpAction(() => Promise.resolve(preflightResponse())),
});

/** The CLI start handler's dependencies: the row's hostname, IP and edge location travel as `extra`; the login URL is added to the answer. */
function cliStartDeps(context: HttpContext): PairingStartDeps<CliStartExtra> {
	return {
		limit: (key) =>
			rateLimiter
				.limit(context, "cliLoginStart", { key })
				.then(({ ok }) => ok),
		start: (hashes, extra, now) =>
			context.runMutation(internal.cli.loginInternal.startLogin, {
				...hashes,
				...extra,
				now,
			}),
		now: Date.now,
		ttlMs: CLI_LOGIN_LIMITS.ttlMs,
		headers: CLI_LOGIN_HEADERS,
		extraBody: (code) => ({ url: cliLoginUrl(code) }),
	};
}

type CliStartExtra = {
	hostname: string;
	ip: string;
	country?: string;
};

/**
 * CLI login start. Unauthenticated on purpose: the CLI has no identity yet.
 * Returns two random secrets and a login URL; grants nothing until a signed-in
 * board member approves the code on the web.
 */
http.route({
	path: CLI_LOGIN_PATHS.start,
	method: "POST",
	handler: httpAction(async (context, request) => {
		const hostname = hostnameOf(await request.json().catch(() => null));
		if (hostname === null)
			return jsonResponse(
				{ error: "bad-request" },
				HTTP_STATUS.BAD_REQUEST,
				CLI_LOGIN_HEADERS
			);
		const site = siteUrl();
		if (site === "")
			return jsonResponse(
				{ error: "unavailable" },
				HTTP_STATUS.SERVICE_UNAVAILABLE,
				CLI_LOGIN_HEADERS
			);
		const country = countryOf(request);
		return startPairingResponse(
			request,
			{
				hostname,
				ip: callerIp(request),
				...(country !== null && { country }),
			},
			cliStartDeps(context)
		);
	}),
});

/**
 * CLI login poll. Authorised by the 256-bit poll secret; hands the session
 * token over once, after approval. A denial answers 403.
 */
http.route({
	path: CLI_LOGIN_PATHS.poll,
	method: "POST",
	handler: httpAction((context, request) =>
		pollPairingResponse(request, {
			limit: (key) =>
				rateLimiter
					.limit(context, "cliLoginPoll", { key })
					.then(({ ok }) => ok),
			claim: async (pollSecretHash, now) => {
				const outcome = await context.runAction(
					internal.cli.loginInternal.claimSession,
					{ pollSecretHash, now }
				);
				if (outcome.status !== "paired")
					return { status: outcome.status };
				return {
					status: "paired",
					body: {
						sessionToken: outcome.sessionToken,
						person: outcome.person,
						expiresAt: outcome.expiresAt,
					},
				};
			},
			now: Date.now,
			headers: CLI_LOGIN_HEADERS,
		})
	),
});

/** The IPv6 bits a rate limit keys on: a host can rotate through its whole /64, so the prefix is the caller. */
const IPV6_PREFIX_GROUPS = 4;

/** The rate-limit key for a caller's IP: the IPv4 address, or the IPv6 /64 prefix. */
function callerKeyOf(ip: string): string {
	const groups = ip.includes(":") ? expandV6Groups(ip) : undefined;
	if (groups === undefined) return ip;
	const prefix = groups
		.slice(0, IPV6_PREFIX_GROUPS)
		.map((group) => Number.parseInt(group, HEX_RADIX).toString(HEX_RADIX));
	return `${prefix.join(":")}::/64`;
}

/** The viewer's country from RDAP for their IP. Limited per caller, so one host cannot run the lookups; a limited caller gets null. */
async function rdapCountryOf(
	context: HttpContext,
	ip: string
): Promise<string | null> {
	if (!isLookupIp(ip)) return null;
	const { ok } = await rateLimiter.limit(context, "cliLoginWhereami", {
		key: callerKeyOf(ip),
	});
	if (!ok) return null;
	const facts = await rdapLookup(ip);
	return facts.country;
}

/**
 * Where the viewer is, by country: Cloudflare's header when it is present,
 * otherwise RDAP's country for the caller's IP (the same source as the start
 * row). To the site's origin only.
 */
http.route({
	path: CLI_LOGIN_PATHS.whereami,
	method: "GET",
	handler: httpAction(async (context, request) => {
		const country =
			countryOf(request) ??
			(await rdapCountryOf(context, callerIp(request)));
		return whereamiResponse(country, siteUrl());
	}),
});

/**
 * The website events list. Public on purpose: only the fields a board member
 * chose to publish; read-only; served through the website's edge cache.
 */
http.route({
	path: WEBSITE_EVENTS_PATH,
	method: "GET",
	handler: httpAction((context) =>
		websiteEventsResponse(() =>
			context.runQuery(internal.events.listWebsiteEvents, {})
		)
	),
});

export default http;
