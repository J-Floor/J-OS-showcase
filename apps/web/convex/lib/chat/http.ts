import { parseJson } from "@j-os/result";
import { ResultAsync } from "neverthrow";

import { bearerMatches } from "../secret.ts";

const BODY_MAX_CHARS = 2_000_000;
const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const HTTP_TOO_LARGE = 413;
const HTTP_TOO_MANY = 429;
const HTTP_SERVER_ERROR = 500;

export type ChatGateDeps = {
	secret: string | undefined;
	limit: () => Promise<boolean>;
};

export type ChatPostDeps<Value> = ChatGateDeps & {
	parse: (value: unknown) => Value | null;
	apply: (value: Value) => Promise<unknown>;
};

function status(code: number): Response {
	return new Response(null, { status: code });
}

/** The checks every chat bot route shares, in order: 404 until the secret is set, 401 on a wrong bearer, 429 when rate limited. Null when the request may go on. */
export async function chatGate(
	request: Request,
	deps: ChatGateDeps
): Promise<Response | null> {
	if (!deps.secret) return status(HTTP_NOT_FOUND);
	if (
		!(await bearerMatches(
			request.headers.get("authorization"),
			deps.secret
		))
	)
		return status(HTTP_UNAUTHORIZED);
	if (!(await deps.limit())) return status(HTTP_TOO_MANY);
	return null;
}

/** A chat bot POST: the gate, then size, shape; 500 when applying fails. Never echoes the body. */
export async function handleChatPost<Value>(
	request: Request,
	deps: ChatPostDeps<Value>
): Promise<Response> {
	const refused = await chatGate(request, deps);
	if (refused) return refused;
	const text = await request.text();
	if (text.length > BODY_MAX_CHARS) return status(HTTP_TOO_LARGE);
	const value = parseJson(text);
	if (value.isErr()) return status(HTTP_BAD_REQUEST);
	const parsed = deps.parse(value.value);
	if (!parsed) return status(HTTP_BAD_REQUEST);
	const applied = await ResultAsync.fromThrowable(
		deps.apply,
		() => "ApplyFailed"
	)(parsed);
	if (applied.isErr()) {
		// A fixed line only: the error may quote the chat text. 500 so the
		// bot retries.
		// oxlint-disable-next-line eslint/no-console -- the operator reads a failed batch in the Convex logs
		console.error("[chat-ingest] apply failed");
		return status(HTTP_SERVER_ERROR);
	}
	return status(HTTP_OK);
}
