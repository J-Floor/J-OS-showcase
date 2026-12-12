// The counter webhook, minus Convex: who may post (a shared secret) and what
// the adapter made of the body. `http.ts` supplies the request and applies
// the updates. Web Crypto only, which every Convex runtime provides.
import { occupancyErrorDetail } from "../errors/occupancy.ts";
import { bearerMatches } from "../secret.ts";

import type { OccupancyProvider } from "./provider.ts";
import type { OccupancyUpdate } from "./update.ts";

export const OCCUPANCY_WEBHOOK_PATH = "/occupancy/webhook";

export const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;

type WebhookOutcome =
	| { status: typeof HTTP_OK; updates: OccupancyUpdate[] }
	| {
			status:
				| typeof HTTP_BAD_REQUEST
				| typeof HTTP_UNAUTHORIZED
				| typeof HTTP_NOT_FOUND;
	  };

export async function readWebhook(
	request: Request,
	options: { provider: OccupancyProvider | null; secret: string | undefined }
): Promise<WebhookOutcome> {
	const { provider, secret } = options;
	if (!provider?.parseWebhook) return { status: HTTP_NOT_FOUND };
	if (!(await bearerMatches(request.headers.get("authorization"), secret)))
		return { status: HTTP_UNAUTHORIZED };
	const parsed = provider.parseWebhook(await request.text(), request.headers);
	if (parsed.isErr()) {
		// oxlint-disable-next-line eslint/no-console -- the operator reads a rejected delivery in the Convex logs
		console.warn(
			`[occupancy-webhook] ${occupancyErrorDetail(parsed.error)}`
		);
		return { status: HTTP_BAD_REQUEST };
	}
	return { status: HTTP_OK, updates: parsed.value };
}
