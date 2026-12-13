import {
	HTTP_STATUS,
	jsonResponse,
	type PairingPollDeps,
} from "../pairing/http.ts";
import { hashPairingSecret, newPairingSecret } from "../pairing/secrets.ts";

import { TV_CORS_HEADERS } from "./constants.ts";
import { scheduleToXml, type ScheduleDay } from "./schedule.ts";
import { bearerToken } from "./tokens.ts";

/** Every TV response: CORS plus `extra`; `no-store` unless `extra` says otherwise. */
export function tvHeaders(
	extra: Record<string, string> = {}
): Record<string, string> {
	return { "Cache-Control": "no-store", ...TV_CORS_HEADERS, ...extra };
}

/**
 * TV's pairing claim. It makes the device token and hands `runClaim` only its
 * hash, so the plaintext token never reaches storage. On "claimed" the token
 * goes back to the device in the poll body, once.
 */
export function tvClaim(
	runClaim: (args: {
		pollSecretHash: string;
		tokenHash: string;
		now: number;
	}) => Promise<"pending" | "claimed" | "unknown" | "expired">
): PairingPollDeps["claim"] {
	return async (pollSecretHash, now) => {
		const token = newPairingSecret();
		const outcome = await runClaim({
			pollSecretHash,
			tokenHash: await hashPairingSecret(token),
			now,
		});
		return outcome === "claimed"
			? { status: "paired", body: { token } }
			: { status: outcome };
	};
}

/** A bodiless response with the TV CORS headers. */
function emptyResponse(status: number): Response {
	return new Response(null, { status, headers: TV_CORS_HEADERS });
}

export function preflightResponse(): Response {
	return emptyResponse(HTTP_STATUS.NO_CONTENT);
}

type TvManifest = {
	version: number;
	transition: "fade" | "slide" | "none";
	/** The built pack's version, only while its zip exists; null sends the TV back to the legacy slide list. */
	packVersion: number | null;
	slides: {
		id: string;
		kind: "image" | "html";
		durationSec: number;
		rev: number;
		src: string;
	}[];
};

type SlideContent =
	| { kind: "html"; htmlText: string }
	| { kind: "image"; fileId: string };

/** What the device-authenticated handlers need, injected so tests need no Convex. */
export type DeviceDeps = {
	authenticate: (tokenHash: string) => Promise<boolean>;
	limit: (name: "tvDevice", key: string) => Promise<boolean>;
	manifest: () => Promise<TvManifest>;
	pack: () => Promise<{ fileId: string; version: number } | null>;
	schedule: (
		tokenHash: string
	) => Promise<{ version: number; days: ScheduleDay[] } | null>;
	content: (id: string) => Promise<SlideContent | null>;
	getBlob: (fileId: string) => Promise<Blob | null>;
};

/** Slide HTML is untrusted: no scripts, no origin, nothing but inline style and https images. */
export const TV_SLIDE_CSP =
	"sandbox; default-src 'none'; img-src data: https:; style-src 'unsafe-inline'";

/** One response for a missing, malformed, unknown or revoked token: nothing to tell them apart. */
function unauthorized(): Response {
	return emptyResponse(HTTP_STATUS.UNAUTHORIZED);
}

/** The token hash when the request carries a live device token, else a ready response. */
async function deviceGate(
	request: Request,
	deps: DeviceDeps
): Promise<{ response: Response } | { tokenHash: string }> {
	const token = bearerToken(request);
	if (token === null) return { response: unauthorized() };
	const tokenHash = await hashPairingSecret(token);
	if (!(await deps.authenticate(tokenHash)))
		return { response: unauthorized() };
	if (!(await deps.limit("tvDevice", tokenHash)))
		return {
			response: jsonResponse(
				{ error: "rate-limited" },
				HTTP_STATUS.TOO_MANY_REQUESTS,
				tvHeaders()
			),
		};
	return { tokenHash };
}

export async function manifestResponse(
	request: Request,
	deps: DeviceDeps
): Promise<Response> {
	const gate = await deviceGate(request, deps);
	if ("response" in gate) return gate.response;
	const schedule = await deps.schedule(gate.tokenHash);
	return jsonResponse(
		{
			...(await deps.manifest()),
			scheduleVersion: schedule?.version ?? null,
		},
		HTTP_STATUS.OK,
		tvHeaders()
	);
}

function noContent(status: number): Response {
	return new Response(null, {
		status,
		headers: tvHeaders(),
	});
}

export async function slideResponse(
	request: Request,
	deps: DeviceDeps
): Promise<Response> {
	const gate = await deviceGate(request, deps);
	if ("response" in gate) return gate.response;
	const id = new URL(request.url).searchParams.get("id");
	if (id === null) return noContent(HTTP_STATUS.NOT_FOUND);
	const slide = await deps.content(id);
	if (slide === null) return noContent(HTTP_STATUS.NOT_FOUND);
	if (slide.kind === "html")
		return new Response(slide.htmlText, {
			status: HTTP_STATUS.OK,
			headers: tvHeaders({
				"Content-Type": "text/html; charset=utf-8",
				"Content-Security-Policy": TV_SLIDE_CSP,
				"X-Content-Type-Options": "nosniff",
				"Cache-Control": "private, no-store",
			}),
		});
	const blob = await deps.getBlob(slide.fileId);
	if (blob === null) return noContent(HTTP_STATUS.NOT_FOUND);
	return new Response(blob, {
		status: HTTP_STATUS.OK,
		headers: tvHeaders({
			"Content-Type": blob.type,
			"X-Content-Type-Options": "nosniff",
			"Cache-Control": "private, no-store",
		}),
	});
}

/**
 * The whole pack as one zip; 404 until the first build. Read-only, device
 * token only. A pack is at most 40 MiB (`TV_PACK_LIMITS.packMaxBytes`), under
 * Convex's 100 MiB HTTP response limit. Rate limit: a TV polls the manifest
 * every 60 s (60 requests an hour) and downloads the pack only when
 * `packVersion` changes, so one download plus the old slide fetches stay far
 * below the 600 requests an hour `tvDevice` allows, and a retry loop on a
 * failed download is capped by the same limiter.
 */
export async function packResponse(
	request: Request,
	deps: DeviceDeps
): Promise<Response> {
	const gate = await deviceGate(request, deps);
	if ("response" in gate) return gate.response;
	const pack = await deps.pack();
	const blob = pack === null ? null : await deps.getBlob(pack.fileId);
	if (pack === null || blob === null) return noContent(HTTP_STATUS.NOT_FOUND);
	return new Response(blob, {
		status: HTTP_STATUS.OK,
		headers: tvHeaders({
			"Content-Type": "application/zip",
			"X-Content-Type-Options": "nosniff",
			"Cache-Control": "private, no-store",
			"X-Tv-Pack-Version": String(pack.version),
			// Browsers hide non-safelisted response headers from scripts otherwise.
			"Access-Control-Expose-Headers": "X-Tv-Pack-Version",
		}),
	});
}

/** One device's power schedule as XML; 404 when it has none. Counts against the same `tvDevice` limiter as every device route. */
export async function scheduleResponse(
	request: Request,
	deps: DeviceDeps
): Promise<Response> {
	const gate = await deviceGate(request, deps);
	if ("response" in gate) return gate.response;
	const schedule = await deps.schedule(gate.tokenHash);
	if (schedule === null) return noContent(HTTP_STATUS.NOT_FOUND);
	return new Response(scheduleToXml(schedule.version, schedule.days), {
		status: HTTP_STATUS.OK,
		headers: tvHeaders({
			"Content-Type": "application/xml; charset=utf-8",
			"X-Content-Type-Options": "nosniff",
			"Cache-Control": "private, no-store",
			"X-Tv-Schedule-Version": String(schedule.version),
			"Access-Control-Expose-Headers": "X-Tv-Schedule-Version",
		}),
	});
}
