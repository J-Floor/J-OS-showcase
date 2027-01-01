// @vitest-environment node
// apps/web/convex/security.invariants.test.ts
//
// Static security invariants over the convex/ source: each rule reads the
// files off disk (hence node, not the app-wide edge-runtime) and is a pure
// function over a path -> source map, so a self-check can feed it an in-memory
// sample with a planted violation and prove the rule can still go red.
import { posix } from "node:path";

import { describe, expect, it } from "vitest";

import {
	codeOf,
	convexSources,
	scrub,
	type Sources,
} from "../test-stubs/convexSources.ts";
import {
	lineOf,
	functionBlocks,
	isFunctionDeclaration,
	enclosingFunctions,
	relativeImports,
	escapeRegExp,
	publicFunctions,
	PUBLIC_EXPORT,
	reachIndex,
	doesReach,
} from "../test-stubs/sourceScan.ts";

import { manifest } from "./cli/manifest.generated.ts";
import type { ApprovalCategory } from "./lib/cliSpec.ts";
import {
	CLI_METHOD,
	CLI_STEP,
	CHAIN_METHODS,
	KIND_BUILDERS,
	PERMISSION_BUILDER,
	RAW_BUILDERS,
} from "./lib/functionBuilders.ts";

// ---------------------------------------------------------------------------
// Rule data
// ---------------------------------------------------------------------------

/**
 * Public Convex functions that run without an auth gate on purpose. Key is
 * `file:export` (or `file:route <path>` for an inline HTTP route); value is
 * why it is safe to call signed out. An entry that is no longer public and
 * ungated fails the stale-entry check, so this list only shrinks by hand.
 */
const PUBLIC_ON_PURPOSE: Record<string, string> = {
	"app.ts:minBuild":
		"the oldest supported build; signed-out builds must see the update screen too",
	"auth.ts:getCurrentUser":
		"returns the caller's own auth user (or null); nothing about anyone else",
	"applications.ts:submitApplication":
		"the public application form; Turnstile, rate limit, identical reply for every address",
	"applications.ts:confirmApplication":
		"the emailed confirm link; authorised by the single-use hashed token",
	"visitors.ts:registerVisitor":
		"the public visitor form; Turnstile, rate limit, identical reply for every address",
	"visitors.ts:confirmVisitor":
		"the emailed visitor confirm link; authorised by the single-use hashed token, and returns the Wi-Fi credentials to whoever holds it",
	"eventCheckIn.ts:confirmEventInvite":
		"the emailed event invite link; authorised by the single-use hashed token, and returns the Wi-Fi credentials to whoever holds it",
	"events.ts:getEventPublic":
		"the public event page: name and times only, no attendees",
	"cli/manifest.ts:manifest":
		"the command list the CLI builds its help from: descriptions and validators only, which the public code already shows; a signed-out CLI reads it to print help, and every command it lists still needs a session",
	"http.ts:route PRESENCE_PATH":
		"the door presence oracle: proves where a request comes from, not who sent it; doorActions checks who",
	"http.ts:route TV_PATHS.pairStart":
		"TV pairing start: the caller is a TV with no identity yet; returns two random secrets, IP rate-limited, capped live rows, grants nothing until a signed-in board member approves",
	"http.ts:route TV_PATHS.pairPoll":
		"authorised by the 256-bit poll secret; delivers the device token once after board approval",
	"http.ts:route TV_PATHS.manifest":
		"authorised by a hashed device token (one identical 401 for missing, unknown or revoked); read-only, returns the slide list",
	"http.ts:route TV_PATHS.slide":
		"authorised by a hashed device token (one identical 401 for missing, unknown or revoked); read-only, returns one enabled slide, HTML under a sandbox CSP",
	"http.ts:route TV_PATHS.pack":
		"authorised by a hashed device token (one identical 401 for missing, unknown or revoked); read-only, returns the built pack zip, rate limited with the other device routes",
	"http.ts:route TV_PATHS.schedule":
		"authorised by a hashed device token (one identical 401 for missing, unknown or revoked); read-only, returns that device's own power schedule, rate limited with the other device routes",
	"http.ts:route CLI_LOGIN_PATHS.start":
		"CLI login start: the caller is a CLI with no identity yet; returns two random secrets, IP rate-limited, capped live rows, grants nothing until a signed-in board member approves",
	"http.ts:route CLI_LOGIN_PATHS.poll":
		"authorised by the 256-bit poll secret; delivers the session token once after board approval",
	"http.ts:route CLI_LOGIN_PATHS.whereami":
		"returns only the caller's own country: Cloudflare's header, else RDAP for the caller's IP, limited per IPv6 /64 or IPv4 address; no data, no state",
	"http.ts:route WEBSITE_EVENTS_PATH":
		"public by design: only the fields a board member chose to publish; read-only; served through the website's edge cache",
	"http.ts:route LEGACY_STATS_PATH":
		"CI reads anonymous build counts with a shared bearer token (lib/legacyStats.ts)",
	"http.ts:route MIRROR_NAMES_PATH":
		"the mirror job reads everyone's names as truncated hashes, never the names, with a shared bearer token (lib/mirrorNames.ts)",
	"http.ts:route OCCUPANCY_WEBHOOK_PATH":
		"the counter webhook: the caller is a device, not a person; it must carry the shared secret, and it carries only anonymous counts",
	"http.ts:route CHAT_PATHS.picture":
		"Chat bot picture route (lib/chat/pictureHttp.ts): the bot is not a person. Same gate as the other chat routes: shared secret (CHAT_INGEST_SECRET), 404 when unset, 401 on a wrong bearer, rate limited. Stores one image, attached to a pending event by its key; answers the same whether or not a row wants it.",
	"http.ts:route CHAT_PATHS.feedback":
		"Chat bot feedback pull route (lib/chat/http.ts): the bot is not a person. Protected by chatGate (shared secret CHAT_INGEST_SECRET, 404 when unset, 401 on wrong bearer, rate limited), returns bounded PII-redacted feedback and canonical partner venues.",
	"http.ts:route CHAT_PATHS[route]":
		"Chat bot routes (suggestions and heartbeat, via chatRoute): the bot is not a person. Shared secret (CHAT_INGEST_SECRET), 404 when unset, rate limited, internal mutations only.",
};

/** Calls that establish who the caller is (and, for requireCaller, what they may do). */
const GATE_CALL = new RegExp(
	[
		String.raw`\b(?:requireCaller\([^)]*\)\s*\.toBeAmong|personForCurrentUser)\(`,
		String.raw`\b[A-Za-z_$][\w$]*\.auth\.getUserIdentity\(`,
		String.raw`(?<![\w$.])${PERMISSION_BUILDER}\([^)]*\)\s*\.the\(`,
	].join("|")
);

const PUBLIC_BUILDER = new RegExp(
	`^(?:${[...RAW_BUILDERS, PERMISSION_BUILDER, ...KIND_BUILDERS].join("|")})$`
);

/** Builders that start a chain: a call of one is an export site only inside
 *  the matched `export const name = ...(` text. */
const CHAIN_BUILDERS = new Set([PERMISSION_BUILDER, ...KIND_BUILDERS]);
const CHAIN_BUILDER_CALL = new RegExp(
	String.raw`(?<![\w$.])(?:${PERMISSION_BUILDER}|(?:${KIND_BUILDERS.join("|")})\s*${CLI_STEP}\.(?:${Object.values(CHAIN_METHODS).join("|")}))\(`,
	"g"
);

/** Modules only an operator runs (CLI / dashboard); never callable by a client. */
const OPERATOR_MODULE =
	/^(?:dev|seed|staging|migrations|purge|backfill\w*|migrate\w*)\.ts$/;

const TOKEN_MINTER = "lib/confirmToken.ts";

/** The lock-provider adapter: the only module that talks HTTP to the locks. */
const DOOR_ADAPTER = "lib/nukiClient.ts";

/** The provider methods that change the lock account. Every non-GET request
 *  in the adapter must sit in one of these, and every call site of one must be
 *  behind the write switch. A new write method goes here. */
const DOOR_WRITE_METHODS = ["actuate", "revokeAuthIds"];

/** Adapter exports that bypass the write switch when imported directly. */
const DOOR_UNGATED_EXPORTS = ["nukiProvider", "revokeAuthIds"];

/** The one module that may build the real provider from the environment. */
const DOOR_FACTORY_IMPORTER = "lib/doorProviderEnv.ts";

// ---------------------------------------------------------------------------
// Source reading and a minimal tokenizer
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Rule 1: public functions need an auth gate
// ---------------------------------------------------------------------------

/**
 * Keys of public functions whose handler reaches no auth gate. The check is
 * textual: naming a gated `internal.x.y` or a gated helper anywhere in the
 * handler (even inside `scheduler.runAfter`) counts as reaching the gate.
 */
/** The one identity read that gates nothing: the activity log stamps the CLI
 *  session onto the row it writes (`lib/activity/log.ts`). Its text is read
 *  as a plain call here, so every public writer does not count as gated
 *  through it. Any other identity read still counts as a gate. */
const LOG_STAMP_FILE = "lib/activity/log.ts";
const LOG_STAMP_READ = "context.auth.getUserIdentity()";

/** How many times the log module reads the stamp's identity call. */
function logStampReads(sources: Sources): number {
	const source = sources.get(LOG_STAMP_FILE) ?? "";
	return source.split(LOG_STAMP_READ).length - 1;
}

/** The real log module must hold exactly one stamp read, or the skip would
 *  hide a second, real gate. A sample with no log module passes through. */
function withoutLogStamp(sources: Sources): Sources {
	const reads = logStampReads(sources);
	if (reads === 0) return sources;
	if (reads !== 1)
		throw new Error(
			`${LOG_STAMP_FILE} must read ${LOG_STAMP_READ} exactly once, found ${reads}; the stamp skip only covers that one read`
		);
	const stripped = new Map(sources);
	stripped.set(
		LOG_STAMP_FILE,
		(sources.get(LOG_STAMP_FILE) ?? "").replace(
			LOG_STAMP_READ,
			"context.auth.stampCli()"
		)
	);
	return stripped;
}

function ungatedPublicFunctions(sources: Sources): string[] {
	const index = reachIndex(withoutLogStamp(sources), GATE_CALL);
	return publicFunctions(sources)
		.filter(
			(publicFunction) =>
				!doesReach(publicFunction.file, publicFunction.text, index)
		)
		.map((publicFunction) => publicFunction.key);
}

/** The permission builder in lib/functions.ts holds the gate for every
 *  function built from it: `forTiers` must call `requireCaller(...).toBeAmong`, and `can`
 *  must build on `forTiers`. */
const ROLE_BUILDER_MODULE = "lib/functions.ts";

function roleBuilderViolations(source: string): string[] {
	const code = codeOf(source);
	const blocks = functionBlocks(code, false);
	function bodyOf(name: string): string | undefined {
		const block = blocks.find((candidate) => candidate.name === name);
		return block ? code.slice(block.start, block.end) : undefined;
	}
	const out: string[] = [];
	const forTiers = bodyOf("forTiers");
	if (forTiers === undefined)
		out.push(`${ROLE_BUILDER_MODULE}: forTiers is missing`);
	else if (!/\brequireCaller\([^)]*\)\s*\.toBeAmong\(/.test(forTiers))
		out.push(
			`${ROLE_BUILDER_MODULE}: forTiers does not call requireCaller(...).toBeAmong`
		);
	if (!/\bforTiers\(/.test(bodyOf("can") ?? ""))
		out.push(`${ROLE_BUILDER_MODULE}: can is not built by forTiers`);
	return out;
}

/** The action gate of `forTiers`: an action has no database, so it asks the
 *  internal query `callerRefusal` (the reference CALLER_REFUSAL) and refuses. */
function actionGateViolations(source: string): string[] {
	const code = codeOf(source);
	const text = scrub(source, true);
	const out: string[] = [];
	const block = functionBlocks(code, false).find(
		(candidate) => candidate.name === "forTiers"
	);
	if (!block) return [`${ROLE_BUILDER_MODULE}: forTiers is missing`];
	const body = code.slice(block.start, block.end);
	if (!/\.runQuery\(\s*CALLER_REFUSAL\b/.test(body))
		out.push(
			`${ROLE_BUILDER_MODULE}: forTiers does not ask CALLER_REFUSAL in its action gate`
		);
	if (!/\bif \(refusal !== null\) refuse\(refusal\)/.test(body))
		out.push(
			`${ROLE_BUILDER_MODULE}: forTiers does not refuse the caller's refusal`
		);
	const reference =
		/const CALLER_REFUSAL\s*=\s*makeFunctionReference<[^;]*?>\(\s*"([^"]+)"/.exec(
			text
		)?.[1];
	const [target = "", name = ""] = (reference ?? "").split(":");
	if (
		target !== ROLE_BUILDER_MODULE.replace(/\.ts$/, "") ||
		name === "" ||
		!new RegExp(`^export const ${name}\\s*=\\s*internalQuery\\(`, "m").test(
			code
		)
	)
		out.push(
			`${ROLE_BUILDER_MODULE}: CALLER_REFUSAL does not name an internalQuery export of this module`
		);
	return out;
}

/** Value imports of a public builder from `_generated/server` or from
 *  `lib/functions` (the trigger-wrapped `mutation`), with the local name each
 *  is bound to. */
function publicBuilderImports(
	source: string
): { builder: string; local: string }[] {
	const out: { builder: string; local: string }[] = [];
	for (const match of source.matchAll(
		/\bimport\s+(type\s+)?\{([^}]*)\}\s*from\s*"(?:\.\.?\/)+(?:_generated\/server|lib\/functions(?:\.ts)?|functions(?:\.ts)?)"/g
	)) {
		if (match[1]) continue;
		const parts = match[2].split(",");
		for (const part of parts) {
			const [builder, local = builder] = part
				.trim()
				.split(/\bas\b/)
				.map((segment) => segment.trim());
			if (PUBLIC_BUILDER.test(builder)) out.push({ builder, local });
		}
	}
	return out;
}

/** `publicEndpoint` is for functions public on purpose and nothing else;
 *  `gatedInHandler` is never for them. */
function builderKindViolations(sources: Sources): string[] {
	return publicFunctions(sources).flatMap(({ key, text }) => {
		const isPublic = key in PUBLIC_ON_PURPOSE;
		if (text.startsWith("publicEndpoint") && !isPublic)
			return [
				`${key} uses publicEndpoint but is not in PUBLIC_ON_PURPOSE: use can(...) or gatedInHandler`,
			];
		if (text.startsWith("gatedInHandler") && isPublic)
			return [`${key} is in PUBLIC_ON_PURPOSE: use publicEndpoint`];
		return [];
	});
}

/** True when `index` falls inside one of the `export const` builder matches. */
function isInsideExport(
	exportSites: readonly RegExpMatchArray[],
	index: number
): boolean {
	return exportSites.some((match) => {
		const start = match.index ?? Number.POSITIVE_INFINITY;
		return index >= start && index < start + match[0].length;
	});
}

/** Calls of an imported query / mutation / action builder, or of a chain
 *  builder (`can(`, `publicEndpoint.asQuery(`), that are not an
 *  `export const name = builder(` site, so publicFunctions cannot see them. */
function hiddenPublicBuilders(sources: Sources): string[] {
	const out: string[] = [];
	for (const [file, source] of sources) {
		const code = codeOf(source);
		const exportSites = [...code.matchAll(PUBLIC_EXPORT)];
		const exported = new Set(
			exportSites.map((match) => match.index + match[0].length - 1)
		);
		for (const { builder, local } of publicBuilderImports(source)) {
			if (CHAIN_BUILDERS.has(builder) && local !== builder)
				out.push(
					`${file} imports ${builder} as ${local}: import it under its own name`
				);
			if (builder === "httpAction" || CHAIN_BUILDERS.has(builder))
				continue;
			const call = new RegExp(
				`(?<![\\w$.])${escapeRegExp(local)}\\(`,
				"g"
			);
			const hiddenCalls = [...code.matchAll(call)].filter(
				(match) => !exported.has(match.index + match[0].length - 1)
			);
			for (const match of hiddenCalls)
				out.push(
					`${file}:${String(lineOf(code, match.index))} calls ${builder} outside export const`
				);
		}
		if (file === ROLE_BUILDER_MODULE) continue;
		const chainCalls = [...code.matchAll(CHAIN_BUILDER_CALL)].filter(
			(match) => !isInsideExport(exportSites, match.index)
		);
		for (const match of chainCalls)
			out.push(
				`${file}:${String(lineOf(code, match.index))} calls ${match[0].slice(0, -1)} outside export const`
			);
	}
	return out;
}

// ---------------------------------------------------------------------------
// Rule 2: operator modules export only internal functions
// ---------------------------------------------------------------------------

function operatorModuleViolations(sources: Sources): string[] {
	const out: string[] = [];
	for (const [file, source] of sources) {
		if (!OPERATOR_MODULE.test(posix.basename(file))) continue;
		for (const match of codeOf(source).matchAll(PUBLIC_EXPORT))
			out.push(`${file}:${match[1]} is a public ${match[2]}`);
		for (const { builder } of publicBuilderImports(source))
			out.push(`${file} imports the public builder ${builder}`);
	}
	return out;
}

// ---------------------------------------------------------------------------
// Rule 3: confirm tokens are minted only in lib/confirmToken.ts
// ---------------------------------------------------------------------------

function tokenMintViolations(sources: Sources): string[] {
	const out: string[] = [];
	for (const [file, source] of sources) {
		if (file === TOKEN_MINTER) continue;
		const text = scrub(source, true);
		for (const match of text.matchAll(
			/\.insert\(\s*["'`]confirmTokens["'`]/g
		))
			out.push(`${file}:${String(lineOf(text, match.index))}`);
	}
	return out;
}

// ---------------------------------------------------------------------------
// Rule 4: door writes go through the write switch
// ---------------------------------------------------------------------------
// Textual: `requireWrites: true` or `doorWritesEnabled(` only has to appear
// earlier in the same top-level declaration as the write call.

/** Top-level statement starts (column 0), for "earlier in this function". */
function topLevelStart(code: string, index: number): number {
	let start = 0;
	for (const match of code.matchAll(
		/^(?:export |async |function |const )/gm
	)) {
		if (match.index > index) break;
		start = match.index;
	}
	return start;
}

function adapterViolations(source: string): string[] {
	const out: string[] = [];
	const code = codeOf(source);
	const text = scrub(source, true);
	const blocks = functionBlocks(code, true);
	function at(index: number): string {
		return `${DOOR_ADAPTER}:${String(lineOf(code, index))}`;
	}

	const switchFunction = blocks.find(
		(block) => block.name === "doorWritesEnabled"
	);
	if (
		!switchFunction ||
		!/process\.env\.NUKI_WRITE_ENABLED\s*===\s*"1"/.test(
			text.slice(switchFunction.start, switchFunction.end)
		)
	)
		out.push(
			`${DOOR_ADAPTER}: doorWritesEnabled() must be process.env.NUKI_WRITE_ENABLED === "1"`
		);

	for (const match of text.matchAll(
		/\brequest\(\s*deps\s*,\s*(?:"([A-Z]+)")?/g
	)) {
		const method = match[1];
		if (!method) {
			out.push(
				`${at(match.index)}: request method is not a literal, so it cannot be checked`
			);
		} else if (method !== "GET") {
			const function_ = enclosingFunctions(blocks, match.index)[0];
			if (!DOOR_WRITE_METHODS.includes(function_))
				out.push(
					`${at(match.index)}: ${method} request in ${function_}; add it to DOOR_WRITE_METHODS so its call sites are checked`
				);
		}
	}

	for (const match of code.matchAll(/\bfetch\(/g))
		if (!enclosingFunctions(blocks, match.index).includes("request"))
			out.push(
				`${at(match.index)}: fetch outside request(); every lock request must go through request()`
			);

	const factory = blocks.find(
		(block) => block.name === "doorProviderFromEnvironment"
	);
	const factoryBody = factory ? code.slice(factory.start, factory.end) : "";
	const guard =
		/if\s*\(\s*options\.requireWrites\s*&&\s*!doorWritesEnabled\(\)\s*\)\s*return\s+err\(/.exec(
			factoryBody
		);
	const build = factoryBody.indexOf("nukiProvider(");
	if (!guard || build === -1 || guard.index > build)
		out.push(
			`${DOOR_ADAPTER}: doorProviderFromEnvironment must return an Err when requireWrites is set and doorWritesEnabled() is false, before building the provider`
		);

	for (const match of code.matchAll(/\bnukiProvider\(/g))
		if (
			!isFunctionDeclaration(code, match.index) &&
			!enclosingFunctions(blocks, match.index).includes(
				"doorProviderFromEnvironment"
			)
		)
			out.push(
				`${at(match.index)}: nukiProvider built outside doorProviderFromEnvironment, past the write switch`
			);
	return out;
}

function doorWriteViolations(sources: Sources): string[] {
	const adapter = sources.get(DOOR_ADAPTER);
	if (adapter === undefined)
		return [`${DOOR_ADAPTER}: door adapter not found`];
	const out = adapterViolations(adapter);
	const writeCall = new RegExp(
		`\\.(${DOOR_WRITE_METHODS.join("|")})\\(`,
		"g"
	);

	for (const [file, source] of sources) {
		if (file === DOOR_ADAPTER) continue;
		const code = codeOf(source);
		const text = scrub(source, true);

		if (/\bNUKI_WRITE_ENABLED\b/.test(text))
			out.push(
				`${file}: reads NUKI_WRITE_ENABLED; only ${DOOR_ADAPTER} may, through doorWritesEnabled()`
			);

		for (const match of code.matchAll(/\bsetDoorProviderForTests\(/g))
			if (!isFunctionDeclaration(code, match.index))
				out.push(
					`${file}:${String(lineOf(code, match.index))}: setDoorProviderForTests outside a test bypasses the write switch`
				);

		if (
			new RegExp(
				`\\bimport\\s+\\*\\s+as\\s+\\w+\\s+from\\s+"[^"]*${escapeRegExp(posix.basename(DOOR_ADAPTER))}"`
			).test(text)
		)
			out.push(
				`${file}: namespace import of ${DOOR_ADAPTER}; import the names it needs`
			);
		for (const [local, target] of relativeImports(file, code, source)) {
			const [targetFile, exported] = target.split("#");
			if (targetFile !== DOOR_ADAPTER) continue;
			if (DOOR_UNGATED_EXPORTS.includes(exported))
				out.push(
					`${file}: imports ${exported} from ${DOOR_ADAPTER}, which skips the write switch; use doorProvider({ requireWrites: true })`
				);
			if (
				exported === "doorProviderFromEnvironment" &&
				file !== DOOR_FACTORY_IMPORTER
			)
				out.push(
					`${file}: imports ${local} from ${DOOR_ADAPTER}; use doorProvider() from ${DOOR_FACTORY_IMPORTER}`
				);
		}

		const switchHelpers = functionBlocks(code, false)
			.filter((block) =>
				/\bdoorWritesEnabled\(/.test(code.slice(block.start, block.end))
			)
			.map((block) => block.name);
		for (const match of code.matchAll(writeCall)) {
			const before = code.slice(
				topLevelStart(code, match.index),
				match.index
			);
			const isGated =
				/\brequireWrites:\s*true\b/.test(before) ||
				/\bdoorWritesEnabled\(/.test(before) ||
				switchHelpers.some((helper) =>
					new RegExp(`\\b${helper}\\(`).test(before)
				);
			if (!isGated)
				out.push(
					`${file}:${String(lineOf(code, match.index))}: .${match[1]}() without the write switch; build the provider with doorProvider({ requireWrites: true }) or check doorWritesEnabled() first`
				);
		}
	}
	return out;
}

// ---------------------------------------------------------------------------
// Rule 5: the CLI never reaches the space, the devices or self-service
// ---------------------------------------------------------------------------

/** Gate subjects the CLI never reaches: the space page, and its Wi-Fi and
 *  house rules. Every TV function is `Space`, so the TV pairing, devices,
 *  slides, config and packs are covered too. */
const CLI_EXCLUDED_SUBJECTS = ["Space", "SpaceInfo"];

/** Whole files the CLI never reaches: the door, the TV and the Wi-Fi. */
const CLI_EXCLUDED_FILE = /^(?:door|tv)\w*\.ts$|^wifi\.ts$/;

/** Single functions the CLI never reaches, whatever their subject: the
 *  caller's own telemetry, Wi-Fi log, onboarding, agreement and push
 *  subscription, and the occupancy counter. Key is `file:export`. */
const CLI_EXCLUDED_EXPORTS = [
	"people.ts:logWifiOpen",
	"people.ts:setLastPath",
	"people.ts:getLastPath",
	"appViews.ts:recordView",
	"notify/subscriptions.ts:subscribe",
	"notify/subscriptions.ts:unsubscribe",
	"onboarding.ts:completeStep",
	"onboarding.ts:getOnboardingHost",
	"onboarding.ts:getState",
	"onboarding.ts:resume",
	"onboarding.ts:setDoorsIntroSeen",
	"agreements.ts:previewAgreement",
	"agreements.ts:signAgreement",
	"occupancy.ts:current",
];

/** The head of a public builder chain: the subject of a permission chain (or
 *  none for gatedInHandler / publicEndpoint), and whether a `.viaCli(` step
 *  follows it. */
const CHAIN_HEAD = new RegExp(
	String.raw`^(?:${PERMISSION_BUILDER}\(\s*"\w+"\s*\)\s*\.the\(\s*"(\w+)"\s*\)|(?:${KIND_BUILDERS.join("|")}))(\s*\.${CLI_METHOD}\()?`
);

function cliExposureViolations(sources: Sources): string[] {
	const out: string[] = [];
	for (const { file, key, literal } of publicFunctions(sources)) {
		const head = CHAIN_HEAD.exec(literal);
		if (!head?.[2]) continue;
		const subject = head[1];
		if (CLI_EXCLUDED_SUBJECTS.includes(subject))
			out.push(
				`${key}: gate subject ${subject} is never exposed to the CLI`
			);
		if (CLI_EXCLUDED_FILE.test(file))
			out.push(`${key}: the ${file} family is never exposed to the CLI`);
		if (CLI_EXCLUDED_EXPORTS.includes(key))
			out.push(`${key}: never exposed to the CLI`);
	}
	return out;
}

/** Calls in a handler that send mail, notify people, or delete a row. Static
 *  and textual: it sees only these names written directly in the handler. The
 *  lifecycle helpers (`applyEvent`, `applyToAll`) are not here: they run for
 *  every stage move, so a name match cannot tell an access change (approval)
 *  from a stage move with none (`applications.setScore`). Access changes are
 *  checked by the classification, not by this rule. */
const APPROVAL_EFFECT = new RegExp(
	String.raw`\b(?:sendEmail|notify)\(|\b(?:ctx|context)\.db\.delete\(`
);

/** An exposed function whose handler directly sends, notifies or deletes must
 *  declare a non-empty `approval`. Limits: a call hidden inside another helper
 *  is not seen, and a web-only function is not checked (it is not reachable
 *  from the CLI, so it needs no approval). */
function approvalViolations(sources: Sources): string[] {
	const out: string[] = [];
	for (const { key, literal } of publicFunctions(sources)) {
		const head = CHAIN_HEAD.exec(literal);
		if (!head?.[2]) continue;
		const handlerAt = literal.search(/\bhandler:/);
		if (handlerAt === -1) continue;
		const effect = APPROVAL_EFFECT.exec(literal.slice(handlerAt));
		if (effect === null) continue;
		const approval = /\bapproval:\s*\[([^\]]*)\]/
			.exec(literal.slice(0, handlerAt))?.[1]
			.trim();
		if (approval === undefined || approval === "")
			out.push(
				`${key} calls ${effect[0].replace(/\($/, "")} and declares no approval`
			);
	}
	return out;
}

/** The least approval each shipped command must declare, from the `command`
 *  and `category` columns of the plan's Appendix A (`docs/superpowers/plans/
 *  2026-12-12-jfloor-cli.md`). Ids are the shipped ones: the table's
 *  "perks set-request-status" is "perks.decide". A command may declare more
 *  than its minimum, never less. The tv commands of Appendix A are not
 *  shipped (Space is excluded), so they have no row here. */
const MINIMUM_APPROVAL: Record<string, readonly ApprovalCategory[]> = {
	"applications.decide": ["access", "notify"],
	"applications.decide-many": ["access", "notify"],
	"events.create": ["notify"],
	"events.delete": ["delete"],
	"events.update": ["notify", "delete"],
	"guests.set-access": ["access", "notify"],
	"guests.set-host": ["access"],
	"guests.upgrade-to-member": ["access", "notify"],
	"inventory.remove-category": ["delete"],
	"inventory.remove-item": ["delete"],
	"inventory.remove-item-type": ["delete"],
	"people.complete-board-step": ["access"],
	"people.kick-out": ["access"],
	"people.transition": ["access", "notify"],
	"people.transition-many": ["access", "notify"],
	"people.update": ["access", "notify"],
	"perks.create": ["notify"],
	"perks.decide": ["notify"],
	"perks.delete": ["delete"],
	"perks.request": ["notify"],
	"projects.create": ["notify"],
	"projects.remove": ["delete"],
	"projects.update": ["notify"],
	"suggestions.approve-event": ["notify"],
	"suggestions.remove": ["delete"],
	"tasks.create": ["notify"],
	"tasks.remove": ["delete"],
	"tasks.remove-many": ["delete"],
	"tasks.update": ["notify"],
};

/** Each command in `minimum` must be listed, and must declare every category
 *  its minimum names. A command missing from `commands` is a violation too. */
function approvalShortfalls(
	commands: readonly { command: string; approval?: readonly string[] }[],
	minimum: Record<string, readonly string[]>
): string[] {
	const out: string[] = [];
	for (const [command, required] of Object.entries(minimum)) {
		const found = commands.find((entry) => entry.command === command);
		if (found === undefined) {
			out.push(`${command}: not in the manifest`);
			continue;
		}
		const declared = found.approval ?? [];
		const missing = required.filter(
			(category) => !declared.includes(category)
		);
		if (missing.length > 0)
			out.push(`${command} lacks approval ${missing.join(", ")}`);
	}
	return out;
}

// ---------------------------------------------------------------------------
// The real tree
// ---------------------------------------------------------------------------

describe("security invariants (convex/)", () => {
	const sources = convexSources();

	it("reads the convex source tree", () => {
		expect(sources.has(DOOR_ADAPTER)).toBe(true);
		expect(sources.has(TOKEN_MINTER)).toBe(true);
		expect(publicFunctions(sources).length).toBeGreaterThan(
			Object.keys(PUBLIC_ON_PURPOSE).length
		);
	});

	it("every public function checks auth or is public on purpose", () => {
		expect(
			logStampReads(sources),
			`${LOG_STAMP_FILE} must read ${LOG_STAMP_READ} exactly once: that is the one identity read the gate rule skips`
		).toBe(1);
		const ungated = ungatedPublicFunctions(sources);
		const missing = ungated.filter((key) => !(key in PUBLIC_ON_PURPOSE));
		expect(
			missing,
			missing
				.map(
					(key) =>
						`${key}: build it with can(...); or build it with gatedInHandler and call requireCaller(...).toBeAmong / personForCurrentUser (or a helper or internal query that calls one) in its handler; or, if it is public by design, build it with publicEndpoint and list it in PUBLIC_ON_PURPOSE with a reason`
				)
				.join("\n")
		).toEqual([]);
		const stale = Object.keys(PUBLIC_ON_PURPOSE).filter(
			(key) => !ungated.includes(key)
		);
		expect(
			stale,
			stale
				.map(
					(key) =>
						`${key}: no longer an ungated public function; remove it from PUBLIC_ON_PURPOSE`
				)
				.join("\n")
		).toEqual([]);
	});

	it("publicEndpoint is only for functions public on purpose", () => {
		const violations = builderKindViolations(sources);
		expect(violations, violations.join("\n")).toEqual([]);
	});

	it("public builders are called only at export const sites", () => {
		const hidden = hiddenPublicBuilders(sources);
		expect(
			hidden,
			`${hidden.join("\n")}\nExport each public function as \`export const name = query(...)\` so the auth-gate check can see it.`
		).toEqual([]);
	});

	it("the permission builder keeps its gate", () => {
		expect(
			roleBuilderViolations(sources.get(ROLE_BUILDER_MODULE) ?? "")
		).toEqual([]);
	});

	it("the action gate of forTiers asks callerRefusal and refuses", () => {
		expect(
			actionGateViolations(sources.get(ROLE_BUILDER_MODULE) ?? "")
		).toEqual([]);
	});

	it("operator modules export only internal functions", () => {
		expect(
			[...sources.keys()].filter((file) =>
				OPERATOR_MODULE.test(posix.basename(file))
			)
		).toEqual(
			expect.arrayContaining([
				"dev.ts",
				"seed.ts",
				"staging.ts",
				"migrations.ts",
				"purge.ts",
			])
		);
		const violations = operatorModuleViolations(sources);
		expect(
			violations,
			`${violations.join("\n")}\nOperator modules use internalQuery / internalMutation / internalAction only.`
		).toEqual([]);
	});

	it(`confirm tokens are minted only in ${TOKEN_MINTER}`, () => {
		const violations = tokenMintViolations(sources);
		expect(
			violations,
			`${violations.join("\n")}\nInserts into confirmTokens; mint through ${TOKEN_MINTER} so the token is stored hashed.`
		).toEqual([]);
	});

	it("door writes go through the write switch", () => {
		const violations = doorWriteViolations(sources);
		expect(violations, violations.join("\n")).toEqual([]);
	});

	it("the CLI never reaches the space, the devices or self-service", () => {
		const violations = cliExposureViolations(sources);
		expect(violations, violations.join("\n")).toEqual([]);
		const keys = publicFunctions(sources).map((entry) => entry.key);
		const missing = CLI_EXCLUDED_EXPORTS.filter(
			(key) => !keys.includes(key)
		);
		expect(
			missing,
			missing
				.map(
					(key) =>
						`${key}: not a public function; remove it from CLI_EXCLUDED_EXPORTS`
				)
				.join("\n")
		).toEqual([]);
	});

	it("an exposed function that deletes, sends or changes access declares approval", () => {
		const violations = approvalViolations(sources);
		expect(violations, violations.join("\n")).toEqual([]);
	});

	it("every command in the minimum table declares at least its approval categories", () => {
		const shortfalls = approvalShortfalls(
			manifest.commands,
			MINIMUM_APPROVAL
		);
		expect(shortfalls, shortfalls.join("\n")).toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// Self-checks: each rule must flag a planted violation
// ---------------------------------------------------------------------------

describe("security invariants self-checks", () => {
	it("flags an ungated public function and accepts every kind of gate", () => {
		const sample = new Map([
			[
				"lib/guard.ts",
				`export async function requireMember(ctx) { return requireCaller(ctx).toBeAmong(["member"]); }`,
			],
			[
				"other.ts",
				`function check(ctx) { return requireCaller(ctx).toBeAmong(["board"]); }`,
			],
			[
				"sample.ts",
				[
					`import { requireMember } from "./lib/guard.ts";`,
					`function check(ctx) { return ctx.db.get("x"); }`,
					`function viaLocal(ctx) { return personForCurrentUser(ctx); }`,
					`export const leak = query({ args: {}, handler: async (ctx) => ctx.db.query("people").collect() });`,
					`export const commented = query({ args: {}, handler: async (ctx) => {`,
					`	// requireCaller(ctx).toBeAmong(["board"])`,
					`	throw new Error("requireCaller(ctx) missing");`,
					`} });`,
					`export const sameName = mutation({ args: {}, handler: async (ctx) => check(ctx) });`,
					`export const direct = query({ args: {}, handler: async (ctx) => { await requireCaller(ctx).toBeAmong(["board"]); } });`,
					`export const bare = gatedInHandler.asQuery({ args: {}, handler: async (ctx) => { requireCaller(ctx); return null; } });`,
					`export const identity = query({ args: {}, handler: async (ctx) => ctx.auth.getUserIdentity() });`,
					`export const helper = mutation({ args: {}, handler: async (ctx) => viaLocal(ctx) });`,
					`export const imported = mutation({ args: {}, handler: async (ctx) => requireMember(ctx) });`,
					`export const viaInternal = action({ args: {}, handler: async (ctx) => ctx.runQuery(internal.sample.gate, {}) });`,
					`export const viaUngatedInternal = action({ args: {}, handler: async (ctx) => ctx.runQuery(internal.sample.open, {}) });`,
					`export const gate = internalQuery({ args: {}, handler: async (ctx) => requireMember(ctx) });`,
					`export const open = internalQuery({ args: {}, handler: async (ctx) => null });`,
				].join("\n"),
			],
			[
				"http.ts",
				`http.route({ path: SECRET_PATH, method: "GET", handler: httpAction(async () => new Response("ok")) });`,
			],
		]);
		expect(
			// oxlint-disable-next-line eslint/id-length -- conventional comparator parameter names
			ungatedPublicFunctions(sample).sort((a, b) => a.localeCompare(b))
		).toEqual([
			"http.ts:route SECRET_PATH",
			"sample.ts:bare",
			"sample.ts:commented",
			"sample.ts:leak",
			"sample.ts:sameName",
			"sample.ts:viaUngatedInternal",
		]);
	});

	it("flags a raw Convex builder in a backend file as public and ungated", () => {
		const sample = new Map([
			[
				"sample.ts",
				`export const leak = query({ args: {}, handler: async () => null });`,
			],
		]);
		expect(ungatedPublicFunctions(sample)).toEqual(["sample.ts:leak"]);
	});

	it("sees a typed export and flags a public builder called elsewhere", () => {
		const sample = new Map([
			[
				"sample.ts",
				[
					`import { query, query as q, mutation, internalQuery } from "./_generated/server";`,
					`import type { action } from "./_generated/server";`,
					`function preset(name) { return mutation({ args: {}, handler: async () => name }); }`,
					`export const reset = preset("x");`,
					`export const typed: Typed = query({ args: {}, handler: async (ctx) => ctx.db.query("people").collect() });`,
					`export const aliased = q({ args: {}, handler: async () => null });`,
					`export const plain = mutation({ args: {}, handler: async () => null });`,
					`export const inner = internalQuery({ args: {}, handler: async () => null });`,
					`// mutation({}) in a comment`,
					`const later = action({});`,
				].join("\n"),
			],
		]);
		expect(
			// oxlint-disable-next-line eslint/id-length -- conventional comparator parameter names
			hiddenPublicBuilders(sample).sort((a, b) => a.localeCompare(b))
		).toEqual([
			"sample.ts:3 calls mutation outside export const",
			"sample.ts:6 calls query outside export const",
		]);
		expect(ungatedPublicFunctions(sample)).toContain("sample.ts:typed");
	});

	it("keeps publicEndpoint for the functions public on purpose", () => {
		const sample = new Map([
			[
				"auth.ts",
				[
					`export const getCurrentUser = gatedInHandler.asQuery({ args: {}, handler: async (ctx) => ctx.auth.getUserIdentity() });`,
					`export const leak = publicEndpoint.asQuery({ args: {}, handler: async () => null });`,
				].join("\n"),
			],
		]);
		expect(builderKindViolations(sample)).toEqual([
			"auth.ts:getCurrentUser is in PUBLIC_ON_PURPOSE: use publicEndpoint",
			"auth.ts:leak uses publicEndpoint but is not in PUBLIC_ON_PURPOSE: use can(...) or gatedInHandler",
		]);
	});

	it("treats can(...) as a gate and publicEndpoint as a public builder", () => {
		const sample = new Map([
			[
				"sample.ts",
				[
					`import { can, gatedInHandler, publicEndpoint } from "./lib/functions.ts";`,
					`export const gated = can("manage").the("Guests").asMutation({ args: {}, handler: async () => null });`,
					`export const gatedQuery = can("view").the("Tasks").asQuery({ args: {}, handler: async () => null });`,
					`export const open = publicEndpoint.asQuery({ args: {}, handler: async (ctx) => ctx.db.query("people").collect() });`,
					`export const checked = gatedInHandler.asMutation({ args: {}, handler: async (ctx) => requireCaller(ctx).toBeAmong(["board"]) });`,
					`const later = publicEndpoint.asMutation({});`,
					`const builder = can("view").the("Tasks");`,
				].join("\n"),
			],
		]);
		expect(ungatedPublicFunctions(sample)).toEqual(["sample.ts:open"]);
		expect(hiddenPublicBuilders(sample)).toEqual([
			"sample.ts:6 calls publicEndpoint.asMutation outside export const",
			"sample.ts:7 calls can outside export const",
		]);
		const operator = new Map([
			[
				"migrations.ts",
				[
					`import { can } from "./lib/functions.ts";`,
					`export const roleRun = can("manage").the("Members").asMutation({ args: {}, handler: async () => null });`,
				].join("\n"),
			],
		]);
		expect(operatorModuleViolations(operator)).toEqual([
			`migrations.ts:roleRun is a public can("${" ".repeat(6)}").the("${" ".repeat(7)}").asMutation`,
			"migrations.ts imports the public builder can",
		]);
	});

	it("flags a permission builder that no longer reaches requireCaller(...).toBeAmong", () => {
		const gated = [
			"function forTiers(tiers) { async function viewer(c) { return requireCaller(c).toBeAmong(tiers); } return { viewer }; }",
			"export function can(action) { return { the: (subject) => forTiers(tiersFor(action, subject)) }; }",
		].join("\n");
		expect(roleBuilderViolations(gated)).toEqual([]);
		expect(
			roleBuilderViolations(
				gated.replace("requireCaller(c).toBeAmong(tiers)", "null")
			)
		).toEqual([
			`${ROLE_BUILDER_MODULE}: forTiers does not call requireCaller(...).toBeAmong`,
		]);
		expect(
			roleBuilderViolations(
				gated.replace(
					"requireCaller(c).toBeAmong(tiers)",
					"requireCaller(c)"
				)
			)
		).toEqual([
			`${ROLE_BUILDER_MODULE}: forTiers does not call requireCaller(...).toBeAmong`,
		]);
		expect(
			roleBuilderViolations(
				gated.replace("forTiers(tiersFor(action, subject))", "({})")
			)
		).toEqual([`${ROLE_BUILDER_MODULE}: can is not built by forTiers`]);
		expect(roleBuilderViolations("export const x = 1;")).toHaveLength(2);
	});

	it("flags a public builder in an operator module", () => {
		const sample = new Map([
			[
				"dev.ts",
				`import { mutation } from "./_generated/server";\nexport const reset = mutation({ args: {}, handler: async () => null });`,
			],
			[
				"notify/backfillThing.ts",
				`import { internalMutation, type MutationCtx } from "../_generated/server";\nexport const run = internalMutation({ args: {}, handler: async () => null });`,
			],
			[
				"migrateX.ts",
				`import { internalMutation, query } from "./_generated/server";\nimport type { QueryCtx } from "./_generated/server";`,
			],
			[
				"people.ts",
				`import { mutation } from "./_generated/server";\nexport const edit = mutation({});`,
			],
		]);
		expect(operatorModuleViolations(sample)).toEqual([
			"dev.ts:reset is a public mutation",
			"dev.ts imports the public builder mutation",
			"migrateX.ts imports the public builder query",
		]);
	});

	it("flags a confirm token minted outside the minter", () => {
		const insert = `await ctx.db.insert(\n\t"confirmTokens", { tokenHash });`;
		const sample = new Map([
			[TOKEN_MINTER, insert],
			[
				"people.ts",
				`// ctx.db.insert("confirmTokens") is not allowed here\n${insert}`,
			],
		]);
		expect(tokenMintViolations(sample)).toEqual(["people.ts:2"]);
	});

	it("parses an .viaCli() step on can and gatedInHandler as part of the chain", () => {
		const sample = new Map([
			[
				"sample.ts",
				[
					`import { can, gatedInHandler } from "./lib/functions.ts";`,
					`export const gated = can("manage").the("Events").viaCli({ command: "events.decide", entity: "thing", done: "done", target: "none", describe: "Decide (one).", whenToUse: "when asked" }).asMutation({ args: {}, handler: async () => {} });`,
					`export const checked = gatedInHandler.viaCli({ command: "x.y", entity: "thing", done: "done", target: "none", describe: "d", whenToUse: "w" }).asQuery({ args: {}, handler: async (ctx) => requireCaller(ctx).toBeAmong(["board"]) });`,
				].join("\n"),
			],
		]);
		expect(publicFunctions(sample).map((entry) => entry.key)).toEqual([
			"sample.ts:gated",
			"sample.ts:checked",
		]);
		expect(ungatedPublicFunctions(sample)).toEqual([]);
		expect(hiddenPublicBuilders(sample)).toEqual([]);
	});

	it("keeps a publicEndpoint chain with an .viaCli() step out of the gated set", () => {
		const sample = new Map([
			[
				"sample.ts",
				`export const leak = publicEndpoint.viaCli({ command: "x.y", entity: "thing", done: "done", target: "none", describe: "d", whenToUse: "w" }).asQuery({ args: {}, handler: async () => null });`,
			],
		]);
		expect(publicFunctions(sample).map((entry) => entry.key)).toEqual([
			"sample.ts:leak",
		]);
		expect(ungatedPublicFunctions(sample)).toEqual(["sample.ts:leak"]);
	});

	it("parses an .viaCli() annotation whose strings hold parens", () => {
		const sample = new Map([
			[
				"sample.ts",
				[
					`export const cancel = can("manage").the("Events").viaCli({ command: "events.cancel", entity: "thing", done: "done", target: "none", describe: "Cancel (or delete) an event", whenToUse: "when a board member cancels (or deletes) an event" }).asMutation({ args: {}, handler: async (ctx) => requireCaller(ctx).toBeAmong(["board"]) });`,
					`export const smile = gatedInHandler.viaCli({ command: "x.smile", entity: "thing", done: "done", target: "none", describe: "Close ( early :)", whenToUse: "w" }).asQuery({ args: {}, handler: async (ctx) => requireCaller(ctx).toBeAmong(["board"]) });`,
				].join("\n"),
			],
		]);
		expect(publicFunctions(sample).map((entry) => entry.key)).toEqual([
			"sample.ts:cancel",
			"sample.ts:smile",
		]);
		expect(ungatedPublicFunctions(sample)).toEqual([]);
	});

	it("flags a chain builder imported under another name", () => {
		const sample = new Map([
			[
				"sample.ts",
				[
					`import { publicEndpoint as pe, gatedInHandler as gh } from "./lib/functions.ts";`,
					`export const leak = pe.asQuery({ args: {}, handler: async () => null });`,
					`export const gated = gh.asQuery({ args: {}, handler: async (ctx) => requireCaller(ctx).toBeAmong(["board"]) });`,
				].join("\n"),
			],
		]);
		expect(hiddenPublicBuilders(sample)).toEqual([
			"sample.ts imports publicEndpoint as pe: import it under its own name",
			"sample.ts imports gatedInHandler as gh: import it under its own name",
		]);
	});

	it("checks the action gate of forTiers and the callerRefusal reference", () => {
		const gate = [
			`const CALLER_REFUSAL = makeFunctionReference<"query", { tiers: string[] }, AuthError | null>("lib/functions:callerRefusal");`,
			`export const callerRefusal = internalQuery({ args: {}, handler: async () => null });`,
			`function forTiers(tiers) {`,
			`	return {`,
			`		asAction: customAction(action, customCtx(async (context) => {`,
			`			const refusal = await context.runQuery(CALLER_REFUSAL, { tiers: [...tiers] });`,
			`			if (refusal !== null) refuse(refusal);`,
			`			return {};`,
			`		})),`,
			`	};`,
			`}`,
		].join("\n");
		expect(actionGateViolations(gate)).toEqual([]);
		expect(
			actionGateViolations(
				gate.replace("if (refusal !== null) refuse(refusal);", "")
			)
		).toEqual([
			`${ROLE_BUILDER_MODULE}: forTiers does not refuse the caller's refusal`,
		]);
		expect(
			actionGateViolations(
				gate.replace(
					"context.runQuery(CALLER_REFUSAL",
					"context.runQuery(OTHER"
				)
			)
		).toEqual([
			`${ROLE_BUILDER_MODULE}: forTiers does not ask CALLER_REFUSAL in its action gate`,
		]);
		expect(
			actionGateViolations(
				gate.replace(
					"lib/functions:callerRefusal",
					"lib/functions:gone"
				)
			)
		).toEqual([
			`${ROLE_BUILDER_MODULE}: CALLER_REFUSAL does not name an internalQuery export of this module`,
		]);
	});

	it("flags a CLI exposure of the space, an excluded file or function", () => {
		const cli = `.viaCli({ command: "x.y", entity: "thing", done: "done", target: "none", describe: "d", whenToUse: "w" })`;
		const sample = new Map([
			[
				"sample.ts",
				[
					`export const spaceRead = can("view").the("Space")${cli}.asQuery({ args: {}, handler: async () => null });`,
					`export const infoRead = can("view").the("SpaceInfo")${cli}.asQuery({ args: {}, handler: async () => null });`,
					`export const members = can("view").the("Members")${cli}.asQuery({ args: {}, handler: async () => null });`,
					`export const hidden = can("view").the("Space").asQuery({ args: {}, handler: async () => null });`,
				].join("\n"),
			],
			[
				"people.ts",
				`export const setLastPath = can("view").the("Members")${cli}.asMutation({ args: {}, handler: async () => null });`,
			],
			[
				"doorLog.ts",
				`export const list = gatedInHandler${cli}.asQuery({ args: {}, handler: async (ctx) => requireCaller(ctx).toBeAmong(["board"]) });`,
			],
			[
				"wifi.ts",
				`export const read = can("view").the("Members")${cli}.asQuery({ args: {}, handler: async () => null });`,
			],
		]);
		expect(cliExposureViolations(sample)).toEqual([
			"sample.ts:spaceRead: gate subject Space is never exposed to the CLI",
			"sample.ts:infoRead: gate subject SpaceInfo is never exposed to the CLI",
			"people.ts:setLastPath: never exposed to the CLI",
			"doorLog.ts:list: the doorLog.ts family is never exposed to the CLI",
			"wifi.ts:read: the wifi.ts family is never exposed to the CLI",
		]);
	});

	it("flags an exposed delete, send or access change with no approval", () => {
		const cli = `.viaCli({ command: "x.y", entity: "thing", done: "done", target: "none", describe: "d", whenToUse: "w"`;
		const sample = new Map([
			[
				"a.ts",
				`export const drop = can("manage").the("Events")${cli}, approval: ["delete"] }).asMutation({ args: {}, handler: async (ctx) => { await ctx.db.delete(id); } });`,
			],
			[
				"b.ts",
				`export const drop = can("manage").the("Events")${cli} }).asMutation({ args: {}, handler: async (ctx) => { await ctx.db.delete(id); } });`,
			],
			[
				"c.ts",
				`export const mail = can("manage").the("Members")${cli}, approval: [] }).asMutation({ args: {}, handler: async (ctx) => { await sendEmail(ctx, {}); } });`,
			],
			[
				"g.ts",
				`export const ping = can("manage").the("Members")${cli} }).asMutation({ args: {}, handler: async (ctx) => { await notify(ctx, {}); } });`,
			],
			[
				"e.ts",
				`export const quiet = can("manage").the("Members").asMutation({ args: {}, handler: async (ctx) => { await ctx.db.delete(id); } });`,
			],
			[
				"f.ts",
				`export const read = can("view").the("Members")${cli} }).asQuery({ args: {}, handler: async (ctx) => ctx.db.get(id) });`,
			],
		]);
		expect(approvalViolations(sample)).toEqual([
			"b.ts:drop calls ctx.db.delete and declares no approval",
			"c.ts:mail calls sendEmail and declares no approval",
			"g.ts:ping calls notify and declares no approval",
		]);
	});

	it("flags a minimum-table command that drops a category, and one missing from the manifest", () => {
		const kickOut = manifest.commands.find(
			(entry) => entry.command === "people.kick-out"
		);
		expect(kickOut).toBeDefined();
		const downgraded = manifest.commands.map((entry) =>
			entry.command === "people.kick-out"
				? { ...entry, approval: [] }
				: entry
		);
		expect(approvalShortfalls(downgraded, MINIMUM_APPROVAL)).toEqual([
			"people.kick-out lacks approval access",
		]);
		expect(
			approvalShortfalls(
				manifest.commands.filter(
					(entry) => entry.command !== "perks.decide"
				),
				MINIMUM_APPROVAL
			)
		).toEqual(["perks.decide: not in the manifest"]);
		expect(approvalShortfalls(manifest.commands, MINIMUM_APPROVAL)).toEqual(
			[]
		);
	});

	describe("door writes", () => {
		const adapter = [
			`export function doorWritesEnabled(): boolean { return process.env.NUKI_WRITE_ENABLED === "1"; }`,
			`async function request(deps: NukiDeps, method: string, path: string): Promise<unknown> {`,
			`	return send();`,
			`	function send(): Promise<Response> { return deps.fetch(path, { method }); }`,
			`}`,
			`export async function revokeAuthIds(deps: NukiDeps, ids: string[]): Promise<void> {`,
			`	await request(deps, "DELETE", "/smartlock/auth", ids);`,
			`}`,
			`export function doorProviderFromEnvironment(options: { requireWrites: boolean }): DoorProvider {`,
			`	if (options.requireWrites && !doorWritesEnabled())`,
			`		return err({ type: "DoorWritesDisabled" });`,
			`	return nukiProvider({ fetch, token: "t" }, []);`,
			`}`,
			`export function nukiProvider(deps: NukiDeps, lockIds: string[]): DoorProvider {`,
			`	return {`,
			`		async readModel(): Promise<{ ok: boolean }> {`,
			`			return request(deps, "GET", "/smartlock");`,
			`		},`,
			`		revokeAuthIds(ids): Promise<void> {`,
			`			return revokeAuthIds(deps, ids);`,
			`		},`,
			`		async actuate(slot, action): Promise<DoorActionResult> {`,
			`			return request(deps, "POST", "/smartlock/1/action", {});`,
			`		},`,
			`	};`,
			`}`,
		].join("\n");
		const gatedCaller = [
			`import { doorProvider } from "./lib/doorProviderEnv.ts";`,
			`function revokeAllowed(): boolean { return doorWritesEnabled(); }`,
			`async function open(ctx, args) {`,
			`	const provider = doorProvider({ requireWrites: true });`,
			`	return provider.actuate(args.lock, "unlock");`,
			`}`,
			`export const revoke = internalAction({ args: {}, handler: async (ctx) => {`,
			`	if (!revokeAllowed()) return null;`,
			`	await doorProvider({ requireWrites: false }).revokeAuthIds(["1"]);`,
			`} });`,
		].join("\n");
		const factory = `import { doorProviderFromEnvironment } from "./nukiClient.ts";\nexport function doorProvider(opts) { return doorProviderFromEnvironment(opts); }`;

		function withFiles(extra: Record<string, string>): Map<string, string> {
			return new Map(
				Object.entries({
					[DOOR_ADAPTER]: adapter,
					[DOOR_FACTORY_IMPORTER]: factory,
					"doorActions.ts": gatedCaller,
					...extra,
				})
			);
		}

		it("accepts the gated structure", () => {
			expect(doorWriteViolations(withFiles({}))).toEqual([]);
		});

		it("flags a write call behind no switch", () => {
			const sample = withFiles({
				"doorHealth.ts": `async function poke() {\n\tconst p = doorProvider({ requireWrites: false });\n\tawait p.actuate("downstairs", "unlock");\n}`,
			});
			expect(doorWriteViolations(sample)).toEqual([
				`doorHealth.ts:3: .actuate() without the write switch; build the provider with doorProvider({ requireWrites: true }) or check doorWritesEnabled() first`,
			]);
		});

		it("flags an adapter write outside the listed write methods", () => {
			const sample = withFiles({
				[DOOR_ADAPTER]: adapter.replace(
					"\t\tasync actuate(",
					`\t\tasync grant(email): Promise<void> {\n\t\t\tawait request(deps, "PUT", "/smartlock/auth", { email });\n\t\t},\n\t\tasync actuate(`
				),
			});
			expect(doorWriteViolations(sample)).toEqual([
				`${DOOR_ADAPTER}:23: PUT request in grant; add it to DOOR_WRITE_METHODS so its call sites are checked`,
			]);
		});

		it("flags a factory that builds the provider without the switch", () => {
			const sample = withFiles({
				[DOOR_ADAPTER]: adapter.replace(
					'\tif (options.requireWrites && !doorWritesEnabled())\n\t\treturn err({ type: "DoorWritesDisabled" });\n',
					""
				),
			});
			expect(doorWriteViolations(sample)).toEqual([
				`${DOOR_ADAPTER}: doorProviderFromEnvironment must return an Err when requireWrites is set and doorWritesEnabled() is false, before building the provider`,
			]);
		});

		it("flags a bypass of the factory, the switch or the test injection", () => {
			const sample = withFiles({
				"doorRevoke.ts": [
					`import { nukiProvider } from "./lib/nukiClient.ts";`,
					`const on = process.env.NUKI_WRITE_ENABLED;`,
					`setDoorProviderForTests(fake);`,
				].join("\n"),
				"lib/occupancy/x.ts": `import { doorProviderFromEnvironment as make } from "../nukiClient.ts";`,
			});
			expect(doorWriteViolations(sample)).toEqual([
				`doorRevoke.ts: reads NUKI_WRITE_ENABLED; only ${DOOR_ADAPTER} may, through doorWritesEnabled()`,
				`doorRevoke.ts:3: setDoorProviderForTests outside a test bypasses the write switch`,
				`doorRevoke.ts: imports nukiProvider from ${DOOR_ADAPTER}, which skips the write switch; use doorProvider({ requireWrites: true })`,
				`lib/occupancy/x.ts: imports make from ${DOOR_ADAPTER}; use doorProvider() from ${DOOR_FACTORY_IMPORTER}`,
			]);
		});
	});
});

describe("security invariants: the log stamp is not a gate", () => {
	it("reads the log stamp's identity call as a plain call, and only that one", () => {
		const sample: Sources = new Map([
			[LOG_STAMP_FILE, `const id = await ${LOG_STAMP_READ};`],
			["sample.ts", `const id = await ctx.auth.getUserIdentity();`],
		]);
		const stripped = withoutLogStamp(sample);
		expect(stripped.get(LOG_STAMP_FILE)).not.toContain(LOG_STAMP_READ);
		expect(stripped.get("sample.ts")).toBe(sample.get("sample.ts"));
	});

	it("refuses a log module that reads the stamp twice", () => {
		const sample: Sources = new Map([
			[
				LOG_STAMP_FILE,
				`const a = await ${LOG_STAMP_READ};\nconst b = await ${LOG_STAMP_READ};`,
			],
		]);
		expect(() => withoutLogStamp(sample)).toThrow(/exactly once, found 2/);
	});

	it("reports a public mutation whose only identity read comes through logActivity as ungated", () => {
		const sample: Sources = new Map([
			[
				LOG_STAMP_FILE,
				`export async function logActivity(context) { return context.auth.getUserIdentity(); }`,
			],
			[
				"sample.ts",
				[
					`import { logActivity } from "./lib/activity/log.ts";`,
					`export const write = mutation({ args: {}, handler: async (ctx) => logActivity(ctx, {}) });`,
				].join("\n"),
			],
		]);
		expect(ungatedPublicFunctions(sample)).toEqual(["sample.ts:write"]);
	});
});
