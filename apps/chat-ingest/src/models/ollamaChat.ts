import { parseJson } from "@j-os/result";
import { err, ok, ResultAsync, type Result } from "neverthrow";

import { requestError, type ModelError } from "./errors.ts";

const OLLAMA_CHAT_TIMEOUT_MS = 600_000;

/** Ollama chat with JSON-schema output. Succeeds with null when the model's reply is not valid JSON. */
export function createOllamaChat(
	baseUrl: string,
	model: string,
	fetcher: typeof fetch = fetch
) {
	return async <Value>(
		system: string,
		user: string,
		schema: object
	): Promise<Result<Value | null, ModelError>> => {
		const sent = await ResultAsync.fromPromise(
			fetcher(`${baseUrl}/api/chat`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					model,
					stream: false,
					think: false,
					format: schema,
					options: { temperature: 0 },
					messages: [
						{ role: "system", content: system },
						{ role: "user", content: user },
					],
				}),
				signal: AbortSignal.timeout(OLLAMA_CHAT_TIMEOUT_MS),
			}),
			(cause) => requestError("ollama chat", cause)
		);
		if (sent.isErr()) return err(sent.error);
		const response = sent.value;
		if (!response.ok)
			return err({ kind: "ollama-status", status: response.status });
		const body = (await response.json().catch(() => ({}))) as {
			message?: { content?: string };
		};
		return ok(
			parseJson(body.message?.content ?? "")
				.map((parsed) => parsed as Value)
				.unwrapOr(null)
		);
	};
}
