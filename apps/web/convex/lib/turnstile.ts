import { invariant } from "@j-os/result";
import { err, ok, okAsync, type Result, ResultAsync } from "neverthrow";

import type { InputError } from "./errors/input.ts";

// The fields we read from Cloudflare's siteverify response. Turnstile has no
// score: a token passes its check or it does not.
export type TurnstileResult = {
	success?: boolean;
	action?: string;
	hostname?: string;
};

export type TurnstileConfig = {
	secret: string;
	hostnames: readonly string[];
};

const SITEVERIFY_URL =
	"https://challenges.cloudflare.com/turnstile/v0/siteverify";
// Turnstile tokens are far shorter than this. A longer one cannot be genuine,
// so it is refused before any request leaves for Cloudflare.
const MAX_TOKEN_LENGTH = 2048;
// A slow siteverify must not hold a form open. Past this it counts as
// unavailable, never as a failed check.
const SITEVERIFY_TIMEOUT_MS = 10_000;
const MAX_ERROR_CODES = 5;
const MAX_ERROR_CODE_LENGTH = 64;
const MAX_HOSTNAME_LENGTH = 253;

// Pure pass/fail decision, factored out so it can be unit-tested without the
// live siteverify fetch. Accept only a successful verification for the form's
// own action, made on one of our hostnames: a token issued for another site
// must not pass here.
export function passesTurnstile(
	result: TurnstileResult,
	expected: { action: string; hostnames: readonly string[] }
): boolean {
	return (
		result.success === true &&
		result.action === expected.action &&
		typeof result.hostname === "string" &&
		expected.hostnames.includes(result.hostname)
	);
}

// The one place that reads the Turnstile configuration, for every caller. A
// missing secret or an empty hostname list is a deployment mistake, so it
// throws with a message naming the variable and the form never reaches the
// check. Fail closed: there is no default.
export function turnstileConfig(
	environment: Record<string, string | undefined> = process.env
): TurnstileConfig {
	const secret = environment.TURNSTILE_SECRET;
	invariant(secret, "Turnstile secret is not configured (TURNSTILE_SECRET)");
	const hostnames = (environment.TURNSTILE_HOSTNAMES ?? "")
		.split(",")
		.map((hostname) => hostname.trim())
		.filter((hostname) => hostname !== "");
	invariant(
		hostnames.length > 0,
		"Turnstile hostnames are not configured (TURNSTILE_HOSTNAMES)"
	);
	return { secret, hostnames };
}

// Verifies a Turnstile token against Cloudflare's siteverify and checks it
// against `action` and the configured hostnames. Ok(false) is a real
// rejection. Any failure to get an answer (network reject, timeout, non-2xx,
// a body that is not a JSON object) is Err(CaptchaUnavailable), so an outage
// is not reported to the applicant as a failed check. The token and the
// secret are never logged. A refusal logs only Cloudflare's error codes, the
// HTTP status and, for a mismatch, the field that was wrong.
export function verifyTurnstileToken(
	token: string,
	action: string,
	config: TurnstileConfig
): ResultAsync<boolean, InputError> {
	// Cloudflare makes each token single-use, and the callers' global rate
	// limit bounds the accepted submissions.
	if (token.length === 0 || token.length > MAX_TOKEN_LENGTH)
		return okAsync(false);
	return ResultAsync.fromPromise(
		fetch(SITEVERIFY_URL, {
			method: "POST",
			headers: {
				"Content-Type": "application/x-www-form-urlencoded",
			},
			body: new URLSearchParams({
				secret: config.secret,
				response: token,
			}).toString(),
			signal: AbortSignal.timeout(SITEVERIFY_TIMEOUT_MS),
		}),
		() => {
			logRefusal({ reason: "unreachable" }, true);
			return unavailable();
		}
	).andThen((response) =>
		// A body that is not JSON reads as `null`, so the status alone
		// decides what a non-2xx answer means.
		ResultAsync.fromSafePromise(
			response.json().catch(() => null) as Promise<unknown>
		).andThen((body) =>
			judgeResponse(response, body, {
				action,
				hostnames: config.hostnames,
			})
		)
	);
}

// Decides one siteverify answer. Non-2xx and a body that is not an object are
// outages; a verdict is judged against the form's action and hostnames.
function judgeResponse(
	response: Response,
	body: unknown,
	expected: { action: string; hostnames: readonly string[] }
): Result<boolean, InputError> {
	const errorCodes = errorCodesOf(body);
	if (!response.ok) {
		logRefusal(
			{ status: response.status, "error-codes": errorCodes },
			true
		);
		return err(unavailable());
	}
	if (!isTurnstileResult(body)) {
		logRefusal({ status: response.status, reason: "unreadable" }, true);
		return err(unavailable());
	}
	if (passesTurnstile(body, expected)) return ok(true);
	const field = mismatchedField(body, expected);
	const detail: Record<string, unknown> = { "error-codes": errorCodes };
	if (field !== undefined) {
		detail.field = field;
		detail.hostname =
			typeof body.hostname === "string"
				? body.hostname.slice(0, MAX_HOSTNAME_LENGTH)
				: undefined;
	}
	const isConfigurationProblem =
		field !== undefined ||
		errorCodes.some((code) => isConfigurationCode(code));
	logRefusal(detail, isConfigurationProblem);
	return ok(false);
}

// A configuration problem logs at warn. An ordinary refusal, such as a spent
// token, logs at log, so it does not read as an alarm.
function logRefusal(
	detail: Record<string, unknown>,
	isConfigurationProblem: boolean
) {
	const line = `[turnstile] verification refused: ${JSON.stringify(detail)}`;
	if (isConfigurationProblem)
		// oxlint-disable-next-line eslint/no-console -- an operator tells a wrong secret or hostname list from an outage here
		console.warn(line);
	else
		// oxlint-disable-next-line eslint/no-console -- an ordinary refusal is recorded without alarm
		console.log(line);
}

// The first field that did not match, for a successful verification only.
function mismatchedField(
	result: TurnstileResult,
	expected: { action: string; hostnames: readonly string[] }
): "action" | "hostname" | undefined {
	if (result.success !== true) return undefined;
	if (result.action !== expected.action) return "action";
	if (
		typeof result.hostname !== "string" ||
		!expected.hostnames.includes(result.hostname)
	)
		return "hostname";
	return undefined;
}

// Keeps at most five error codes, each at most 64 characters, so a log line
// stays small whatever the body holds.
function errorCodesOf(body: unknown): string[] {
	if (typeof body !== "object" || body === null) return [];
	const codes = (body as { "error-codes"?: unknown })["error-codes"];
	if (!Array.isArray(codes)) return [];
	return codes
		.filter((code): code is string => typeof code === "string")
		.slice(0, MAX_ERROR_CODES)
		.map((code) => code.slice(0, MAX_ERROR_CODE_LENGTH));
}

// A wrong secret is a deployment problem, not a refused token.
function isConfigurationCode(code: string): boolean {
	return code === "invalid-input-secret" || code === "missing-input-secret";
}

function isTurnstileResult(body: unknown): body is TurnstileResult {
	return typeof body === "object" && body !== null;
}

function unavailable(): InputError {
	return { type: "CaptchaUnavailable" };
}
