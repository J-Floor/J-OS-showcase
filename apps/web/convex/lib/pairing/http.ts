import { hashPairingSecret, newPairingSecret } from "./secrets.ts";

/** The status codes the pairing and TV HTTP handlers answer with. */
export const HTTP_STATUS = {
	OK: 200,
	NO_CONTENT: 204,
	BAD_REQUEST: 400,
	UNAUTHORIZED: 401,
	FORBIDDEN: 403,
	NOT_FOUND: 404,
	GONE: 410,
	TOO_MANY_REQUESTS: 429,
	SERVICE_UNAVAILABLE: 503,
} as const;

const POLL_SECRET = /^[0-9a-f]{64}$/;

/** What starting a pairing needs from the outside world. `Extra` is whatever the caller stores beside the hashes. */
export type PairingStartDeps<Extra> = {
	limit: (key: string) => Promise<boolean>;
	start: (
		hashes: { codeHash: string; pollSecretHash: string },
		extra: Extra,
		now: number
	) => Promise<boolean>;
	now: () => number;
	ttlMs: number;
	headers: Record<string, string>;
	/** Body fields the caller adds to the start answer, derived from the new code. */
	extraBody?: (code: string) => Record<string, unknown>;
};

/** A poll's answer: still waiting, gone, refused, or approved with extra body fields for the caller. */
export type ClaimOutcome =
	| { status: "pending" | "expired" | "unknown" | "denied" }
	| { status: "paired"; body: Record<string, unknown> };

/** What polling a pairing needs from the outside world. */
export type PairingPollDeps = {
	limit: (key: string) => Promise<boolean>;
	claim: (pollSecretHash: string, now: number) => Promise<ClaimOutcome>;
	now: () => number;
	headers: Record<string, string>;
};

/** The rate-limit key for a caller: its Cloudflare-reported IP, or "unknown". */
export function callerIp(request: Request): string {
	return request.headers.get("cf-connecting-ip") ?? "unknown";
}

/** A JSON response with `headers` plus `Content-Type: application/json`. */
export function jsonResponse(
	body: unknown,
	status: number,
	headers: Record<string, string>
): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { ...headers, "Content-Type": "application/json" },
	});
}

/** A device asks for a pairing: two fresh secrets, only their hashes are stored. */
export async function startPairingResponse<Extra>(
	request: Request,
	extra: Extra,
	deps: PairingStartDeps<Extra>
): Promise<Response> {
	if (!(await deps.limit(callerIp(request))))
		return jsonResponse(
			{ error: "rate-limited" },
			HTTP_STATUS.TOO_MANY_REQUESTS,
			deps.headers
		);
	const code = newPairingSecret();
	const pollSecret = newPairingSecret();
	const now = deps.now();
	const isStored = await deps.start(
		{
			codeHash: await hashPairingSecret(code),
			pollSecretHash: await hashPairingSecret(pollSecret),
		},
		extra,
		now
	);
	return isStored
		? jsonResponse(
				{
					code,
					pollSecret,
					expiresAt: now + deps.ttlMs,
					...deps.extraBody?.(code),
				},
				HTTP_STATUS.OK,
				deps.headers
			)
		: jsonResponse(
				{ error: "busy" },
				HTTP_STATUS.SERVICE_UNAVAILABLE,
				deps.headers
			);
}

/** The string in a request body's named field, when it matches the given pattern; else null. */
export function stringFieldOf(
	body: unknown,
	field: string,
	pattern: RegExp
): string | null {
	if (typeof body !== "object" || body === null || !(field in body))
		return null;
	const value = (body as Record<string, unknown>)[field];
	return typeof value === "string" && pattern.test(value) ? value : null;
}

function pollSecretOf(body: unknown): string | null {
	return stringFieldOf(body, "pollSecret", POLL_SECRET);
}

/** The device polls with its poll secret; the outcome's body is returned once, on approval. */
export async function pollPairingResponse(
	request: Request,
	deps: PairingPollDeps
): Promise<Response> {
	if (!(await deps.limit(callerIp(request))))
		return jsonResponse(
			{ error: "rate-limited" },
			HTTP_STATUS.TOO_MANY_REQUESTS,
			deps.headers
		);
	const secret = pollSecretOf(await request.json().catch(() => null));
	if (secret === null)
		return jsonResponse(
			{ error: "bad-request" },
			HTTP_STATUS.BAD_REQUEST,
			deps.headers
		);
	const outcome = await deps.claim(
		await hashPairingSecret(secret),
		deps.now()
	);
	if (outcome.status === "paired")
		return jsonResponse(
			{ status: "paired", ...outcome.body },
			HTTP_STATUS.OK,
			deps.headers
		);
	if (outcome.status === "pending")
		return jsonResponse(
			{ status: "pending" },
			HTTP_STATUS.OK,
			deps.headers
		);
	if (outcome.status === "denied")
		return jsonResponse(
			{ status: "denied" },
			HTTP_STATUS.FORBIDDEN,
			deps.headers
		);
	return jsonResponse(
		{ status: outcome.status },
		outcome.status === "expired" ? HTTP_STATUS.GONE : HTTP_STATUS.NOT_FOUND,
		deps.headers
	);
}
