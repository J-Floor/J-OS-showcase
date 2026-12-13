// Refuses a CLI-marked session on every Better Auth path the CLI does not need.
//
// Why it resolves tokens itself: Better Auth runs every plugin `before` hook on
// the request as the client sent it. The bearer and crossDomain rewrites are
// applied to the headers only after all hooks have run, so this guard cannot
// read the session they would produce. It finds every session carrier (each
// Authorization bearer, each session cookie in `Cookie` and `Better-Auth-Cookie`,
// from both `ctx.headers` and `ctx.request.headers`) and checks the token it
// names. Cookie values are read with better-call's own `parseCookies`, the
// reader better-auth's `getSignedCookie` uses, so the guard and the session
// route see the same value.
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { parseCookies } from "better-call";
import { Result } from "neverthrow";

import { CLI_USER_AGENT_PREFIX } from "./cliSpec.ts";

/** The paths a CLI-marked session may still call: its token, its own user, and signing out. */
const CLI_OPEN_PATHS: readonly string[] = [
	"/convex/token",
	"/get-session",
	"/sign-out",
];

/**
 * A session value as the carriers may send it, signed or not: `<token>` or
 * `<token>.<signature>` with a 44-character base64 signature ending in `=`.
 * Anything else is malformed and refused.
 */
const SESSION_VALUE_FORM = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9+/]{43}=)?$/;

const BEARER = /^bearer /i;
const COOKIE_HEADERS = ["cookie", "better-auth-cookie"] as const;

function tryDecode(text: string): string {
	return Result.fromThrowable(decodeURIComponent)(text).unwrapOr(text);
}

/**
 * The session value a `Cookie`-style header carries under `name`, read by
 * better-call's `parseCookies` (first match wins). Undefined when absent or empty.
 */
export function cookieSessionValueOf(
	header: string,
	name: string
): string | undefined {
	const value = parseCookies(header).get(name);
	return value === "" ? undefined : value;
}

/**
 * The token a session value names: everything before its last dot, split as
 * better-call's `getSignedCookie` splits a signed value.
 */
export function tokenOf(value: string): string {
	const dot = value.lastIndexOf(".");
	return dot < 0 ? value : value.slice(0, dot);
}

/**
 * The session values one request carries: the bearer's token (as sent and
 * decoded, the forms the bearer plugin could read), and the session cookie in
 * each cookie header. First match per header only.
 */
function carriedValuesOf(headers: Headers, cookieName: string): string[] {
	const values: string[] = [];
	const authorization = headers.get("authorization");
	if (authorization !== null && BEARER.test(authorization)) {
		const sent = authorization.slice("bearer ".length).trim();
		values.push(sent);
		const decoded = tryDecode(sent);
		if (decoded !== sent) values.push(decoded);
	}
	for (const header of COOKIE_HEADERS) {
		const cookie = headers.get(header);
		if (cookie === null) continue;
		const value = cookieSessionValueOf(cookie, cookieName);
		if (value !== undefined) values.push(value);
	}
	return values;
}

/**
 * A Better Auth plugin: a CLI-marked session is refused on every path except
 * `CLI_OPEN_PATHS`. Appended last in `createAuth`'s plugins; the guard does not
 * depend on that order (see the header comment).
 */
export function cliSessionGuard(): BetterAuthPlugin {
	return {
		id: "cli-session-guard",
		hooks: {
			before: [
				{
					matcher: (context) =>
						!CLI_OPEN_PATHS.includes(context.path ?? ""),
					handler: createAuthMiddleware(async (context) => {
						const cookieName =
							context.context.authCookies.sessionToken.name;
						const requests = [
							context.headers,
							context.request?.headers,
						];
						const values = requests.flatMap((headers) =>
							headers ? carriedValuesOf(headers, cookieName) : []
						);
						for (const value of values)
							if (!SESSION_VALUE_FORM.test(value))
								// tsgolint-disable-next-line no-throw -- Better Auth refuses a request only by throwing APIError from a hook
								throw new APIError("FORBIDDEN", {
									message:
										"This request carries a malformed session token.",
								});
						const { internalAdapter } = context.context;
						const tokens = [
							...new Set(values.map((value) => tokenOf(value))),
						];
						const sessions = await Promise.all(
							tokens.map((token) =>
								internalAdapter.findSession(token)
							)
						);
						if (
							sessions.some((found) =>
								found?.session.userAgent?.startsWith(
									CLI_USER_AGENT_PREFIX
								)
							)
						)
							// tsgolint-disable-next-line no-throw -- Better Auth refuses a request only by throwing APIError from a hook
							throw new APIError("FORBIDDEN", {
								message:
									"This session is for the command-line client only.",
							});
					}),
				},
			],
		},
	};
}
