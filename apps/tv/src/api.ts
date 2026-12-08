import { err, ok, Result, ResultAsync } from "neverthrow";

import { apiBase } from "./config.ts";

export type Manifest = {
	version: number;
	transition: "fade" | "slide" | "none";
	/** The built pack's version; null before one exists, absent on an older backend. */
	packVersion?: number | null;
	/** The device's power schedule version; null when it has none, absent on an older backend. */
	scheduleVersion?: number | null;
	slides: {
		id: string;
		kind: "image" | "html";
		durationSec: number;
		rev: number;
		src: string;
	}[];
};

export type PackDownload = {
	zip: Uint8Array;
	/** The version the server built this zip at (`X-Tv-Pack-Version`); undefined when the header is absent or not a number. */
	version: number | undefined;
};

export type PairingStart = {
	code: string;
	pollSecret: string;
	expiresAt: number;
};

/**
 * Why a request gave no answer. `unauthorized` (401) drops the token and
 * re-pairs; `missing` (404) is a slide or pack that is not there; `http` is any
 * other non-2xx (429, 5xx); `network` is a fetch, body, timeout or abort
 * failure. The callers retry the last two on the next tick.
 */
export type ApiError =
	| { kind: "unauthorized" }
	| { kind: "missing" }
	| { kind: "http"; status: number }
	| { kind: "network" };

export type ApiResult<Value> = Result<Value, ApiError>;

const NETWORK: ApiError = { kind: "network" };

export type PairingPoll =
	| { status: "pending" }
	| { status: "paired"; token: string }
	| { status: "expired" | "unknown" };

const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const HTTP_GONE = 410;

const SLIDE_PATH = "/tv/slide";

function url(path: string): string {
	return `${apiBase()}${path}`;
}

/** A manifest `src` is data from the network: only a slide path on the API's own origin may carry the token. */
function slideUrl(source: string): string | undefined {
	const base = new URL(apiBase());
	const resolve = Result.fromThrowable(
		(path: string) => new URL(path, base),
		() => {}
	);
	const resolved = resolve(source);
	if (resolved.isErr()) return undefined;
	const isOwn =
		resolved.value.origin === base.origin &&
		resolved.value.pathname.startsWith(SLIDE_PATH);
	return isOwn ? resolved.value.href : undefined;
}

/** A manifest, slide or pairing request that has not finished by now is a network error: a half-open connection never fails on its own. */
const REQUEST_TIMEOUT_MS = 30_000;
const MS_PER_MINUTE = 60_000;
const PACK_TIMEOUT_MINUTES = 5;
/** The pack is up to 40 MiB: five minutes is about 1 Mbit/s, below that the TV could not keep up with edits anyway. */
const PACK_TIMEOUT_MS = PACK_TIMEOUT_MINUTES * MS_PER_MINUTE;

/**
 * Runs `run` with a signal that aborts after `ms` or when `outer` (the
 * caller's stop signal) aborts. The timer covers reading the body too, since
 * `run` does that. Not AbortSignal.timeout (Chrome 103; the TV runs 76). The
 * timer and listener are released on every path. A fetch, body or abort
 * failure inside `run` becomes `network`.
 */
async function withTimeout<Value>(
	ms: number,
	outer: AbortSignal | undefined,
	run: (signal: AbortSignal) => Promise<ApiResult<Value>>
): Promise<ApiResult<Value>> {
	const controller = new AbortController();
	function abort(): void {
		controller.abort();
	}
	if (outer?.aborted) abort();
	outer?.addEventListener("abort", abort);
	const timer = setTimeout(abort, ms);
	const settled = await ResultAsync.fromPromise(
		run(controller.signal),
		() => NETWORK
	);
	clearTimeout(timer);
	outer?.removeEventListener("abort", abort);
	return settled.andThen((result) => result);
}

function bearer(token: string): HeadersInit {
	return { Authorization: `Bearer ${token}` };
}

/** Starts a pairing; an `http` error carries the non-2xx status. */
export async function startPairing(): Promise<ApiResult<PairingStart>> {
	return withTimeout(REQUEST_TIMEOUT_MS, undefined, async (signal) => {
		const response = await fetch(url("/tv/pair/start"), {
			method: "POST",
			signal,
		});
		return response.ok
			? ok((await response.json()) as PairingStart)
			: err({ kind: "http", status: response.status });
	});
}

/** `expired` and `unknown` come back as 410 and 404 with a status body; anything else non-2xx is an `http` error. */
export async function pollPairing(
	pollSecret: string
): Promise<ApiResult<PairingPoll>> {
	return withTimeout(REQUEST_TIMEOUT_MS, undefined, async (signal) => {
		const response = await fetch(url("/tv/pair/poll"), {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ pollSecret }),
			signal,
		});
		return response.ok ||
			response.status === HTTP_GONE ||
			response.status === HTTP_NOT_FOUND
			? ok((await response.json()) as PairingPoll)
			: err({ kind: "http", status: response.status });
	});
}

/** `stop` aborts the request (the caller was stopped); it also aborts after the request timeout. */
export async function fetchManifest(
	token: string,
	stop?: AbortSignal
): Promise<ApiResult<Manifest>> {
	return withTimeout(REQUEST_TIMEOUT_MS, stop, async (signal) => {
		const response = await fetch(url("/tv/manifest"), {
			headers: bearer(token),
			signal,
		});
		if (response.status === HTTP_UNAUTHORIZED)
			return err({ kind: "unauthorized" });
		if (!response.ok) return err({ kind: "http", status: response.status });
		return ok((await response.json()) as Manifest);
	});
}

/** A bearer GET of a resource that may be gone: 401 and 404 mapped, any other non-2xx an `http` error, else `read` takes the response. */
async function getResource<Value>(
	request: { target: string; token: string; timeoutMs: number },
	stop: AbortSignal | undefined,
	read: (response: Response) => Promise<Value>
): Promise<ApiResult<Value>> {
	const { target, token, timeoutMs } = request;
	return withTimeout(timeoutMs, stop, async (signal) => {
		const response = await fetch(target, {
			headers: bearer(token),
			signal,
		});
		if (response.status === HTTP_UNAUTHORIZED)
			return err({ kind: "unauthorized" });
		if (response.status === HTTP_NOT_FOUND) return err({ kind: "missing" });
		if (!response.ok) return err({ kind: "http", status: response.status });
		return ok(await read(response));
	});
}

/** `missing` is a slide that is gone (404) or whose `src` points outside the API; the caller skips it. */
export async function fetchSlide(
	token: string,
	source: string,
	stop?: AbortSignal
): Promise<ApiResult<Blob>> {
	const target = slideUrl(source);
	return target === undefined
		? err({ kind: "missing" })
		: getResource(
				{ target, token, timeoutMs: REQUEST_TIMEOUT_MS },
				stop,
				(response) => response.blob()
			);
}

const PACK_PATH = "/tv/pack";
const PACK_VERSION_HEADER = "X-Tv-Pack-Version";

/** A versioned download: bearer fetch, 401 and 404 mapped, the version read from the response header. */
async function fetchVersioned<Body>(
	options: {
		path: string;
		versionHeader: string;
		timeoutMs: number;
	},
	token: string,
	stop: AbortSignal | undefined,
	read: (response: Response) => Promise<Body>
): Promise<ApiResult<{ body: Body; version: number | undefined }>> {
	return getResource(
		{ target: url(options.path), token, timeoutMs: options.timeoutMs },
		stop,
		async (response) => {
			const header = response.headers.get(options.versionHeader);
			const version =
				header === null || header.trim() === ""
					? Number.NaN
					: Number(header);
			return {
				body: await read(response),
				version: Number.isInteger(version) ? version : undefined,
			};
		}
	);
}

/**
 * The whole pack; `missing` until the server has built one. The version comes
 * from the response header, not the manifest: a rebuild can land between the
 * two requests, and the zip is what was actually downloaded. `stop` aborts
 * the download (the caller was stopped); it also aborts after the pack timeout.
 */
export async function fetchPack(
	token: string,
	stop?: AbortSignal
): Promise<ApiResult<PackDownload>> {
	const result = await fetchVersioned(
		{
			path: PACK_PATH,
			versionHeader: PACK_VERSION_HEADER,
			timeoutMs: PACK_TIMEOUT_MS,
		},
		token,
		stop,
		async (response) => new Uint8Array(await response.arrayBuffer())
	);
	return result.map(({ body, version }) => ({ zip: body, version }));
}

const SCHEDULE_PATH = "/tv/schedule";
const SCHEDULE_VERSION_HEADER = "X-Tv-Schedule-Version";

/** The device's power schedule as XML; `missing` when none is set. The version comes from the response header, as for the pack. */
export async function fetchSchedule(
	token: string,
	stop?: AbortSignal
): Promise<ApiResult<{ xml: string; version: number | undefined }>> {
	const result = await fetchVersioned(
		{
			path: SCHEDULE_PATH,
			versionHeader: SCHEDULE_VERSION_HEADER,
			timeoutMs: REQUEST_TIMEOUT_MS,
		},
		token,
		stop,
		(response) => response.text()
	);
	return result.map(({ body, version }) => ({ xml: body, version }));
}
