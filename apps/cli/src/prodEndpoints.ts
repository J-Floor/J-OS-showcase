// The production Convex URLs, read from `.claude/skills/cli/prod-endpoints.json` in
// this J-OS checkout. The CLI is linked from a checkout, so `git pull` keeps them current.
// The file sits under `.claude/`, which the public mirror drops.

import { err, ok, Result } from "neverthrow";

import { CliError } from "./cliError.ts";
import { EXIT_FAILED } from "./exitCodes.ts";
import { isRecord } from "./guards.ts";
import { readTextFile } from "./textFile.ts";

const PROD_ENDPOINTS_FILE = new URL(
	"../../../.claude/skills/cli/prod-endpoints.json",
	import.meta.url
);
export const CONVEX_CLOUD_SUFFIX = ".convex.cloud";
export const CONVEX_SITE_SUFFIX = ".convex.site";
/** The endpoints file is missing, not JSON, or names a host the CLI will not use. failure.ts answers it with `git pull`. */
export const ENDPOINTS_INVALID_CODE = "EndpointsInvalid";
const UNREADABLE_MESSAGE =
	"The prod CLI endpoints are missing or unreadable. Run jfloor from a J-OS checkout, and git pull there.";

type ProductionEndpoints = { convexUrl: string; siteUrl: string };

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
export function parseProductionEndpoints(
	value: unknown
): Result<ProductionEndpoints, CliError> {
	if (
		!isRecord(value) ||
		!isHostedAt(value.convexUrl, CONVEX_CLOUD_SUFFIX) ||
		!isHostedAt(value.siteUrl, CONVEX_SITE_SUFFIX)
	)
		return err(unreadable());
	return ok({ convexUrl: value.convexUrl, siteUrl: value.siteUrl });
}

/** The file's text, or null when it cannot be read. */
export function readProductionEndpointsFile(): string | null {
	return readTextFile(PROD_ENDPOINTS_FILE);
}

/** Parses the endpoints file text. A missing file or bad JSON gives the checkout error. */
export function loadProductionEndpoints(
	read: () => string | null
): Result<ProductionEndpoints, CliError> {
	const text = read();
	if (text === null) return err(unreadable());
	const json = Result.fromThrowable(
		(raw: string) => JSON.parse(raw) as unknown
	)(text);
	if (json.isErr()) return err(unreadable());
	return parseProductionEndpoints(json.value);
}
