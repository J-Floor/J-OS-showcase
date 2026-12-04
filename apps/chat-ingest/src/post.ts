const FIRST_WAIT_MS = 2000;
const SECOND_WAIT_MS = 8000;
const THIRD_WAIT_MS = 32_000;
const BACKOFF_MS = [FIRST_WAIT_MS, SECOND_WAIT_MS, THIRD_WAIT_MS];
const SERVER_ERROR = 500;
const TOO_MANY_REQUESTS = 429;
const ATTEMPT_TIMEOUT_MS = 30_000;

function wait(ms: number): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, ms);
	});
}

function isRetryable(status: number): boolean {
	return status === TOO_MANY_REQUESTS || status >= SERVER_ERROR;
}

/** One attempt: null on success, a failure description when worth retrying, a throw otherwise. A timed-out attempt counts as a network error. */
async function attemptOnce(
	fetcher: typeof fetch,
	url: string,
	secret: string,
	body: unknown
): Promise<string | null> {
	const response = await fetcher(url, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			authorization: `Bearer ${secret}`,
		},
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
	}).catch(() => null);
	if (response?.ok) return null;
	if (response && !isRetryable(response.status))
		throw new Error(`POST failed with status ${response.status}`);
	return response ? `status ${response.status}` : "network error";
}

/** POSTs JSON with the bearer secret. Retries network errors, 429 and 5xx; errors name the status only, never the body. */
export async function postJson(
	url: string,
	secret: string,
	body: unknown,
	options: {
		fetcher?: typeof fetch;
		attempts?: number;
		sleep?: (ms: number) => Promise<void>;
	} = {}
): Promise<void> {
	const fetcher = options.fetcher ?? fetch;
	const attempts = options.attempts ?? BACKOFF_MS.length + 1;
	const sleep = options.sleep ?? wait;
	let failure = "network error";
	for (let attempt = 0; attempt < attempts; attempt += 1) {
		if (attempt > 0)
			await sleep(
				BACKOFF_MS[Math.min(attempt - 1, BACKOFF_MS.length - 1)] ?? 0
			);
		const result = await attemptOnce(fetcher, url, secret, body);
		if (result === null) return;
		failure = result;
	}
	throw new Error(`POST failed with ${failure} after ${attempts} attempts`);
}
