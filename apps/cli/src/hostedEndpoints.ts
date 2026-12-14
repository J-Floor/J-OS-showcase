// The Convex URLs of a hosted deployment (prod, staging), read from
// `.claude/skills/cli/<deployment>-endpoints.json` in this J-OS checkout. The CLI is
// linked from a checkout, so `git pull` keeps them current. The files sit under
// `.claude/`, which the public mirror drops.

import { err, ok, Result } from "neverthrow";

import type { Deployment } from "./config.ts";
import { CliError } from "./cliError.ts";
import { EXIT_FAILED } from "./exitCodes.ts";
import { isRecord } from "./guards.ts";
import { readTextFile } from "./textFile.ts";

/** A deployment the CLI reaches through an endpoints file in the checkout: every one but dev. */
export type HostedDeployment = Exclude<Deployment, "dev">;

function endpointsFile(deployment: HostedDeployment): URL {
	return new URL(
		`../../../.claude/skills/cli/${deployment}-endpoints.json`,
		import.meta.url
	);
}
export const CONVEX_CLOUD_SUFFIX = ".convex.cloud";
export const CONVEX_SITE_SUFFIX = ".convex.site";
/** The endpoints file is missing, not JSON, or names a host the CLI will not use. failure.ts answers it with `git pull`. */
export const ENDPOINTS_INVALID_CODE = "EndpointsInvalid";
const UNREADABLE_MESSAGE =
	"The CLI endpoints for this deployment are missing or unreadable.";

type HostedEndpoints = { convexUrl: string; siteUrl: string };

/** An https URL on the Convex host suffix. The CLI sends the sign-in bearer to these hosts. */
function isHostedAt(value: unknown, suffix: string): value is string {
	if (typeof value !== "string") return false;
	return Result.fromThrowable((raw: string) => new URL(raw))(value).match(
		(url) => url.protocol === "https:" && url.hostname.endsWith(suffix),
		() => false
	);
}

function unreadable(): CliError {
	return new CliError(UNREADABLE_MESSAGE, EXIT_FAILED, {
		code: ENDPOINTS_INVALID_CODE,
	});
}

/** Accepts only the two Convex URLs; anything else is refused. */
export function parseHostedEndpoints(
	value: unknown
): Result<HostedEndpoints, CliError> {
	if (
		!isRecord(value) ||
		!isHostedAt(value.convexUrl, CONVEX_CLOUD_SUFFIX) ||
		!isHostedAt(value.siteUrl, CONVEX_SITE_SUFFIX)
	)
		return err(unreadable());
	return ok({ convexUrl: value.convexUrl, siteUrl: value.siteUrl });
}

/** The deployment's endpoints file text, or null when it cannot be read. */
export function readHostedEndpointsFile(
	deployment: HostedDeployment
): string | null {
	return readTextFile(endpointsFile(deployment));
}

/** Parses the endpoints file text. A missing file or bad JSON gives the checkout error. */
export function loadHostedEndpoints(
	read: () => string | null
): Result<HostedEndpoints, CliError> {
	const text = read();
	if (text === null) return err(unreadable());
	const json = Result.fromThrowable(
		(raw: string) => JSON.parse(raw) as unknown
	)(text);
	if (json.isErr()) return err(unreadable());
	return parseHostedEndpoints(json.value);
}
