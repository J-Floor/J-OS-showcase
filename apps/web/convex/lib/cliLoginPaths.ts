// The CLI login routes, their limits, and the pure checks the handlers make.
// The handlers themselves are in `convex/http.ts`; the pairing core they run
// on is `lib/pairing/http.ts`.
import { HTTP_STATUS, jsonResponse, stringFieldOf } from "./pairing/http.ts";

export const CLI_LOGIN_PATHS = {
	start: "/cli/login/start",
	poll: "/cli/login/poll",
	whereami: "/cli/login/whereami",
} as const;

/** A pairing lives as long as a TV's: ten minutes. Live rows are capped as the TV ones are. */
export const CLI_LOGIN_LIMITS = {
	ttlMs: 600_000,
	maxLivePairings: 20,
	rdapTimeoutMs: 3_000,
} as const;

/** Every CLI login response: never cached. */
export const CLI_LOGIN_HEADERS = { "Cache-Control": "no-store" } as const;

const HOSTNAME = /^[A-Za-z0-9._-]{1,64}$/;
const COUNTRY = /^[A-Z]{2}$/;
const IP_TEXT = /^[0-9A-Fa-f.:]{2,45}$/;

/** The hostname a start body names, or null when it is missing or malformed. */
export function hostnameOf(body: unknown): string | null {
	return stringFieldOf(body, "hostname", HOSTNAME);
}

/** An IP that may be sent to the RDAP service: IPv4 or IPv6 text only. */
export function isLookupIp(ip: string): boolean {
	return IP_TEXT.test(ip);
}

/** The ISO country code the edge reports, or null. */
export function countryOf(request: Request): string | null {
	const country = request.headers.get("cf-ipcountry");
	return country !== null && COUNTRY.test(country) ? country : null;
}

/** The whereami answer: the caller's own country, to the site's origin only. */
export function whereamiResponse(request: Request, site: string): Response {
	const origin = site === "" ? null : new URL(site).origin;
	return jsonResponse({ country: countryOf(request) }, HTTP_STATUS.OK, {
		...CLI_LOGIN_HEADERS,
		...(origin === null ? {} : { "Access-Control-Allow-Origin": origin }),
	});
}
