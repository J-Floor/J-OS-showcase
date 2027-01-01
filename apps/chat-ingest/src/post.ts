import { err, ok, type Result } from "neverthrow";

import type { FeedbackResponse } from "./contract.ts";

const FIRST_WAIT_MS = 2000;
const SECOND_WAIT_MS = 8000;
const THIRD_WAIT_MS = 32_000;
const BACKOFF_MS = [FIRST_WAIT_MS, SECOND_WAIT_MS, THIRD_WAIT_MS];
const SERVER_ERROR = 500;
const TOO_MANY_REQUESTS = 429;
const ATTEMPT_TIMEOUT_MS = 30_000;
const FEEDBACK_TIMEOUT_MS = 15_000;

function wait(ms: number): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, ms);
	});
}

function isRetryable(status: number): boolean {
	return status === TOO_MANY_REQUESTS || status >= SERVER_ERROR;
}

/** Why a POST did not go through: refused for good, or still failing after every attempt. */
export type PostError =
	| { kind: "rejected"; status: number }
	| { kind: "exhausted"; failure: string; attempts: number };

export function describePostError(error: PostError): string {
	return error.kind === "rejected"
		? `POST failed with status ${error.status}`
		: `POST failed with ${error.failure} after ${error.attempts} attempts`;
}

/** What one POST carries: its headers (without the secret) and its body. */
type Request = { headers: Record<string, string>; body: string | Uint8Array };

/** One attempt: ok(null) on success, ok(description) when worth retrying, an error otherwise. A timed-out attempt counts as a network error. */
async function attemptOnce(
	fetcher: typeof fetch,
	url: string,
	secret: string,
	request: Request
): Promise<Result<string | null, PostError>> {
	const response = await fetcher(url, {
		method: "POST",
		headers: { ...request.headers, authorization: `Bearer ${secret}` },
		body: request.body,
		signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
	}).catch(() => null);
	if (response?.ok) return ok(null);
	if (response && !isRetryable(response.status))
		return err({ kind: "rejected", status: response.status });
	return ok(response ? `status ${response.status}` : "network error");
}

/** A picture to post: its bytes, their type, and the suggestion it belongs to. */
type PictureBody = {
	bytes: Uint8Array;
	contentType: string;
	sourceKey: string;
};

type Options = {
	fetcher?: typeof fetch;
	attempts?: number;
	sleep?: (ms: number) => Promise<void>;
};

/** POSTs JSON with the bearer secret. Retries network errors, 429 and 5xx; errors name the status only, never the body. */
export function postJson(
	url: string,
	secret: string,
	body: unknown,
	options: Options = {}
): Promise<Result<void, PostError>> {
	return postRequest(
		url,
		secret,
		{
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		},
		options
	);
}

/** POSTs a picture of a suggestion: its type in the content type, the source key encoded in `x-source-key`. */
export function postPicture(
	url: string,
	secret: string,
	picture: PictureBody,
	options: Options = {}
): Promise<Result<void, PostError>> {
	return postRequest(
		url,
		secret,
		{
			headers: {
				"content-type": picture.contentType,
				"x-source-key": encodeURIComponent(picture.sourceKey),
			},
			body: picture.bytes,
		},
		options
	);
}

async function postRequest(
	url: string,
	secret: string,
	request: Request,
	options: Options
): Promise<Result<void, PostError>> {
	const fetcher = options.fetcher ?? fetch;
	const attempts = options.attempts ?? BACKOFF_MS.length + 1;
	const sleep = options.sleep ?? wait;
	let failure = "network error";
	for (let attempt = 0; attempt < attempts; attempt += 1) {
		if (attempt > 0)
			await sleep(
				BACKOFF_MS[Math.min(attempt - 1, BACKOFF_MS.length - 1)] ?? 0
			);
		const result = await attemptOnce(fetcher, url, secret, request);
		if (result.isErr()) return err(result.error);
		if (result.value === null) return ok();
		failure = result.value;
	}
	return err({ kind: "exhausted", failure, attempts });
}

function isFeedbackResponse(value: unknown): value is FeedbackResponse {
	if (typeof value !== "object" || value === null) return false;
	const record = value as Record<string, unknown>;
	return (
		Array.isArray(record.feedback) &&
		Array.isArray(record.partnerVenues) &&
		record.partnerVenues.every((item) => typeof item === "string")
	);
}

/** GETs recent board feedback for nightly calibration. Fail-open: single attempt with 15s timeout. */
export async function fetchFeedback(
	url: string,
	secret: string,
	options: { fetcher?: typeof fetch } = {}
): Promise<Result<FeedbackResponse, PostError>> {
	const fetcher = options.fetcher ?? fetch;
	const response = await fetcher(url, {
		method: "GET",
		headers: { authorization: `Bearer ${secret}` },
		signal: AbortSignal.timeout(FEEDBACK_TIMEOUT_MS),
	}).catch(() => null);
	if (!response)
		return err({
			kind: "exhausted",
			failure: "network error",
			attempts: 1,
		});
	if (!response.ok) return err({ kind: "rejected", status: response.status });
	const body: unknown = await response.json().catch(() => null);
	if (!isFeedbackResponse(body))
		return err({
			kind: "exhausted",
			failure: "invalid json",
			attempts: 1,
		});
	return ok(body);
}
