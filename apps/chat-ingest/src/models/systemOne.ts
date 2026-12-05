import { err, ok, ResultAsync, type Result } from "neverthrow";

import { requestError, type ModelError } from "./errors.ts";

export type Question =
	| {
			type: "noul";
			instructions: string;
			criteria?: { false: string; true: string };
	  }
	| { type: "choice"; instructions: string; criteria: Record<string, string> }
	| { type: "score"; instructions: string; criteria: string[] };

export type Answer =
	| { type: "noul"; noul: number }
	| {
			type: "choice";
			choice: string;
			probabilities: Record<string, number>;
			confidence: number;
	  }
	| {
			type: "score";
			score: number;
			probabilities: Record<string, number>;
			confidence: number;
	  };

const SYSTEMONE_TIMEOUT_MS = 600_000;

/** Ollama's decision API. The error message carries the status and the server's reason, never the chat text. */
export function createSystemOne(
	baseUrl: string,
	model: string,
	fetcher: typeof fetch = fetch
) {
	return async (
		state: string,
		questions: Record<string, Question>
	): Promise<Result<Record<string, Answer>, ModelError>> => {
		const sent = await ResultAsync.fromPromise(
			fetcher(`${baseUrl}/v1/systemone`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					model,
					state,
					questions,
					keep_alive: "10m",
				}),
				signal: AbortSignal.timeout(SYSTEMONE_TIMEOUT_MS),
			}),
			(cause) => requestError("systemone", cause)
		);
		if (sent.isErr()) return err(sent.error);
		const response = sent.value;
		const body = (await response.json().catch(() => ({}))) as {
			answers?: Record<string, Answer>;
			error?: string;
		};
		if (!response.ok || !body.answers)
			return err({
				kind: "systemone-status",
				status: response.status,
				reason: body.error ?? "no answers",
			});
		return ok(body.answers);
	};
}
