import { ResultAsync } from "neverthrow";

type Environment = { CONVEX_SITE_URL?: string };
type Context = {
	request: Request;
	env: Environment;
	waitUntil: (promise: Promise<unknown>) => void;
};
/** Seconds a good answer stays in the site's edge cache. */
const TTL = 300;
/** Mirrors the app's public Convex HTTP route (`apps/web/convex/http.ts`). */
const UPSTREAM_PATH = "/website/events";
const HTTP_SERVICE_UNAVAILABLE = 503;

function unavailable(): Response {
	return new Response(null, {
		status: HTTP_SERVICE_UNAVAILABLE,
		headers: { "Cache-Control": "no-store" },
	});
}

/** The upstream answer as a cacheable response; `undefined` when upstream says no. */
const fetchUpstream = ResultAsync.fromThrowable(
	async (
		context: Context,
		cache: Cache,
		key: Request,
		url: string
	): Promise<Response | undefined> => {
		const upstream = await fetch(url);
		if (!upstream.ok) return undefined;
		const response = new Response(await upstream.text(), {
			headers: {
				"Content-Type": "application/json",
				"Cache-Control": `public, max-age=${TTL}`,
			},
		});
		context.waitUntil(cache.put(key, response.clone()));
		return response;
	},
	(cause) => cause
);

/**
 * Same-origin view of the app's published events, cached with the Cache API
 * in the site's own zone under one fixed key, so the upstream is called about
 * once per TTL per edge location. The visitor's query string changes neither
 * the key nor the fixed upstream URL. Failures answer 503 and are never cached,
 * so the page keeps the list it was built with.
 */
export async function onRequestGet(context: Context): Promise<Response> {
	// `default` is the Cloudflare zone cache, absent from the DOM CacheStorage type.
	const cache = (caches as CacheStorage & { default: Cache }).default;
	const key = new Request(new URL("/api/events", context.request.url));
	const hit = await cache.match(key);
	if (hit) return hit;
	const base = context.env.CONVEX_SITE_URL;
	if (!base) return unavailable();
	const result = await fetchUpstream(
		context,
		cache,
		key,
		`${base}${UPSTREAM_PATH}`
	);
	return result.unwrapOr(undefined) ?? unavailable();
}
