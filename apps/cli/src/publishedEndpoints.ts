// The production Convex URLs, read from the app origin. The CLI knows only the
// public app domain; the web build publishes `jfloor-cli.json` there with the
// deployment it was built for. The answer is cached privately after first use.
import { homedir } from "node:os";
import { join } from "node:path";

import { err, ok, Result, ResultAsync } from "neverthrow";

import { CliError, networkError } from "./cliError.ts";
import { EXIT_FAILED } from "./exitCodes.ts";
import { isRecord } from "./guards.ts";
import { cacheDirectory } from "./paths.ts";
import { readCachedJson, writeCacheFile } from "./privateFile.ts";

export const PROD_APP_ORIGIN = "https://app.thejfloor.com";
const PUBLISHED_ENDPOINTS_PATH = "/jfloor-cli.json";
const CACHE_FILE = "prod-endpoints.json";
export const CONVEX_CLOUD_SUFFIX = ".convex.cloud";
export const CONVEX_SITE_SUFFIX = ".convex.site";
const UNREADABLE_CODE = "EndpointsInvalid";
const UNREADABLE_MESSAGE = "J-OS published CLI endpoints this CLI cannot read.";

// Keep in step with apps/web/vite/cliEndpoints.ts: it writes `jfloor-cli.json` in the
// `{ convexUrl, siteUrl }` shape this type and parsePublishedEndpoints read.
type PublishedEndpoints = { convexUrl: string; siteUrl: string };

export type PublishedEndpointDeps = {
	origin: string;
	fetch: typeof fetch;
	cachePath: string;
};

/** An https URL on the Convex host suffix. The CLI sends the sign-in bearer to these hosts. */
function isHostedAt(value: unknown, suffix: string): value is string {
	if (typeof value !== "string") return false;
	return Result.fromThrowable((raw: string) => new URL(raw))(value).match(
		(url) => url.protocol === "https:" && url.hostname.endsWith(suffix),
		() => false
	);
}

/** Accepts only the two Convex URLs; anything else is refused. */
export function parsePublishedEndpoints(
	value: unknown
): Result<PublishedEndpoints, CliError> {
	if (
		!isRecord(value) ||
		!isHostedAt(value.convexUrl, CONVEX_CLOUD_SUFFIX) ||
		!isHostedAt(value.siteUrl, CONVEX_SITE_SUFFIX)
	)
		return err(
			new CliError(UNREADABLE_MESSAGE, EXIT_FAILED, {
				code: UNREADABLE_CODE,
			})
		);
	return ok({ convexUrl: value.convexUrl, siteUrl: value.siteUrl });
}

export function endpointsCachePath(home: string = homedir()): string {
	return join(cacheDirectory(home), CACHE_FILE);
}

async function fetchPublished(
	deps: PublishedEndpointDeps
): Promise<Result<PublishedEndpoints, CliError>> {
	const reply = await ResultAsync.fromPromise(
		deps.fetch(`${deps.origin}${PUBLISHED_ENDPOINTS_PATH}`),
		(cause) => networkError(cause)
	);
	if (reply.isErr()) return err(reply.error);
	if (!reply.value.ok)
		return err(
			new CliError(
				`J-OS did not publish its CLI endpoints (HTTP ${reply.value.status}).`,
				EXIT_FAILED
			)
		);
	const body = await reply.value.json().then(
		(json: unknown) => json,
		() => null
	);
	return parsePublishedEndpoints(body);
}

/** The cached endpoints when present, otherwise fetched from the app origin and cached. */
export async function loadPublishedEndpoints(
	deps: PublishedEndpointDeps
): Promise<Result<PublishedEndpoints, CliError>> {
	const cached = await readCachedJson(deps.cachePath, parsePublishedEndpoints, {
		missing: new CliError("No cached CLI endpoints.", EXIT_FAILED, {
			code: "EndpointsMissing",
		}),
		unreadable: new CliError(UNREADABLE_MESSAGE, EXIT_FAILED, {
			code: UNREADABLE_CODE,
		}),
	});
	if (cached.isOk()) return cached;
	const fresh = await fetchPublished(deps);
	if (fresh.isErr()) return fresh;
	// A cache that cannot be written only costs one fetch next time.
	writeCacheFile(deps.cachePath, `${JSON.stringify(fresh.value)}\n`);
	return fresh;
}

export function defaultPublishedDeps(): PublishedEndpointDeps {
	return {
		origin: PROD_APP_ORIGIN,
		fetch: globalThis.fetch,
		cachePath: endpointsCachePath(),
	};
}
