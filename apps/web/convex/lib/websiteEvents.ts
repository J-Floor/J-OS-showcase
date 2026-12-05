import { ResultAsync } from "neverthrow";

import type { WebsiteEvent } from "../events.ts";

export const WEBSITE_EVENTS_PATH = "/website/events";
const HTTP_OK = 200;
const HTTP_SERVICE_UNAVAILABLE = 503;
// Applies only to callers of this route directly; the website's Pages Function
// (apps/landing-page/functions/api/events.ts) owns the cache the site relies on.
const CACHE = "public, max-age=300, stale-while-revalidate=3600";

/** The published events as JSON. Read-only. */
export async function websiteEventsResponse(
	load: () => Promise<WebsiteEvent[]>
): Promise<Response> {
	const body = await ResultAsync.fromThrowable(
		async () => JSON.stringify(await load()),
		() => "unavailable"
	)();
	if (body.isErr())
		return new Response(JSON.stringify({ error: body.error }), {
			status: HTTP_SERVICE_UNAVAILABLE,
			headers: {
				"Content-Type": "application/json",
				"Cache-Control": "no-store",
			},
		});
	return new Response(body.value, {
		status: HTTP_OK,
		headers: {
			"Content-Type": "application/json",
			"Cache-Control": CACHE,
		},
	});
}
