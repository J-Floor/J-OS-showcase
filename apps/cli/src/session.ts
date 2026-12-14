import { ConvexHttpClient } from "convex/browser";
import { err, ok, Result, ResultAsync } from "neverthrow";

import { CliError, networkError } from "./cliError.ts";
import {
	type Deployment,
	type Endpoints,
	endpoints as resolveEndpoints,
} from "./config.ts";
import { EXIT_FAILED, EXIT_NOT_SIGNED_IN } from "./exitCodes.ts";
import { HTTP_FORBIDDEN, HTTP_UNAUTHORIZED } from "./httpStatus.ts";
import { SIGN_IN_ENDED_MESSAGE } from "./serverError.ts";
import { defaultTokenDeps, load, type TokenStoreDeps } from "./tokenStore.ts";

export const TOKEN_REFRESH_LEAD_MS = 60_000;
const MIN_REFRESH_MS = 5_000;
const MAX_TIMER_MS = 2_147_483_647;
const MS_PER_SECOND = 1000;

type Session = { siteUrl: string; sessionToken: string };

export type SessionDeps = {
	fetch: typeof fetch;
	now: () => number;
	token: TokenStoreDeps;
	endpoints: (target: Deployment) => Result<Endpoints, CliError>;
};

function defaultSessionDeps(): SessionDeps {
	return {
		fetch: globalThis.fetch,
		now: Date.now,
		token: defaultTokenDeps(),
		endpoints: (target) => resolveEndpoints(target),
	};
}

type MintedToken = { token: string; expSeconds: number };

function expiryOf(text: string): unknown {
	const parsed: unknown = JSON.parse(text);
	if (typeof parsed !== "object" || parsed === null) return undefined;
	return (parsed as { exp?: unknown }).exp;
}

export function jwtExpirySeconds(jwt: string): Result<number, CliError> {
	const payload = jwt.split(".")[1] ?? "";
	const exp = Result.fromThrowable(() =>
		expiryOf(Buffer.from(payload, "base64url").toString("utf8"))
	)().unwrapOr(undefined);
	if (typeof exp === "number") return ok(exp);
	return err(
		new CliError("J-OS sent a Convex token without an expiry.", EXIT_FAILED)
	);
}

export function refreshDelayMs(expSeconds: number, nowMs: number): number {
	const untilRefresh =
		expSeconds * MS_PER_SECOND - TOKEN_REFRESH_LEAD_MS - nowMs;
	return Math.min(MAX_TIMER_MS, Math.max(MIN_REFRESH_MS, untilRefresh));
}

/** A GET with the session token as its bearer. A transport failure is a network error; the status is the caller's to read. */
export async function bearerGet(
	url: string,
	sessionToken: string,
	fetcher: typeof fetch
): Promise<Result<Response, CliError>> {
	return ResultAsync.fromPromise(
		fetcher(url, {
			headers: { Authorization: `Bearer ${sessionToken}` },
			// The bearer must never follow a redirect to another host.
			redirect: "error",
		}),
		(cause) => networkError(cause)
	);
}

async function fetchConvexToken(
	siteUrl: string,
	sessionToken: string,
	fetcher: typeof fetch
): Promise<Result<string, CliError>> {
	const sent = await bearerGet(`${siteUrl}/api/auth/convex/token`, sessionToken, fetcher);
	if (sent.isErr()) return err(sent.error);
	const response = sent.value;
	if (
		response.status === HTTP_UNAUTHORIZED ||
		response.status === HTTP_FORBIDDEN
	) {
		return err(new CliError(SIGN_IN_ENDED_MESSAGE, EXIT_NOT_SIGNED_IN));
	}
	if (!response.ok) {
		return err(
			new CliError(
				`J-OS refused the session (HTTP ${response.status}).`,
				EXIT_FAILED
			)
		);
	}
	const body = (await response.json().catch(() => null)) as {
		token?: unknown;
	} | null;
	const token = body?.token;
	if (typeof token !== "string")
		return err(new CliError("J-OS sent no Convex token.", EXIT_FAILED));
	return ok(token);
}

async function mintToken(
	siteUrl: string,
	sessionToken: string,
	deps: SessionDeps
): Promise<Result<MintedToken, CliError>> {
	const token = await fetchConvexToken(siteUrl, sessionToken, deps.fetch);
	if (token.isErr()) return err(token.error);
	const expSeconds = jwtExpirySeconds(token.value);
	if (expSeconds.isErr()) return err(expSeconds.error);
	return ok({ token: token.value, expSeconds: expSeconds.value });
}

async function refreshToken(
	client: ConvexHttpClient,
	session: Session,
	deps: SessionDeps
): Promise<void> {
	const next = await mintToken(session.siteUrl, session.sessionToken, deps);
	// A failed refresh leaves the old token in place; the next call reports the auth error.
	if (next.isErr()) return;
	client.setAuth(next.value.token);
	scheduleRefresh(client, session, next.value.expSeconds, deps);
}

function scheduleRefresh(
	client: ConvexHttpClient,
	session: Session,
	expSeconds: number,
	deps: SessionDeps
): void {
	const timer = setTimeout(
		() => {
			void refreshToken(client, session, deps);
		},
		refreshDelayMs(expSeconds, deps.now())
	);
	// A pending refresh must not keep a finished CLI command alive.
	timer.unref();
}

/** A client with no session. It calls the public functions only: the command list that help is built from. */
export function anonymousClient(target: Deployment): Result<ConvexHttpClient, CliError> {
	return resolveEndpoints(target).map(({ convexUrl }) => new ConvexHttpClient(convexUrl));
}

export async function convexClient(
	target: Deployment,
	deps: SessionDeps = defaultSessionDeps()
): Promise<Result<ConvexHttpClient, CliError>> {
	const found = deps.endpoints(target);
	if (found.isErr()) return err(found.error);
	const sessionToken = await load(target, deps.token);
	if (sessionToken === null) {
		return err(
			new CliError(
				"Not signed in.",
				EXIT_NOT_SIGNED_IN
			)
		);
	}
	const { convexUrl, siteUrl } = found.value;
	const minted = await mintToken(siteUrl, sessionToken, deps);
	if (minted.isErr()) return err(minted.error);
	const client = new ConvexHttpClient(convexUrl);
	client.setAuth(minted.value.token);
	scheduleRefresh(
		client,
		{ siteUrl, sessionToken },
		minted.value.expSeconds,
		deps
	);
	return ok(client);
}
