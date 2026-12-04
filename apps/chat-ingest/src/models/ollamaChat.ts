const OLLAMA_CHAT_TIMEOUT_MS = 600_000;

/** Ollama chat with JSON-schema output. Returns null when the model's reply is not valid JSON. */
export function createOllamaChat(
	baseUrl: string,
	model: string,
	fetcher: typeof fetch = fetch
) {
	return async <T>(
		system: string,
		user: string,
		schema: object
	): Promise<T | null> => {
		const response = await fetcher(`${baseUrl}/api/chat`, {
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
		});
		if (!response.ok) throw new Error(`ollama chat ${response.status}`);
		const body = (await response.json().catch(() => ({}))) as {
			message?: { content?: string };
		};
		try {
			return JSON.parse(body.message?.content ?? "") as T;
		} catch {
			return null;
		}
	};
}
