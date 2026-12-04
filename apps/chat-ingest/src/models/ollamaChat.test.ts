import { describe, expect, it } from "vitest";

import { createOllamaChat } from "./ollamaChat.ts";

function fakeFetch(content: string) {
	const calls: { url: string; init: RequestInit }[] = [];
	const fetcher = ((url: string, init: RequestInit) => {
		calls.push({ url, init });
		return Promise.resolve(
			new Response(JSON.stringify({ message: { content } }), {
				status: 200,
			})
		);
	}) as unknown as typeof fetch;
	return { fetcher, calls };
}

describe("createOllamaChat", () => {
	it("posts a schema-constrained chat and parses the reply", async () => {
		const { fetcher, calls } = fakeFetch('{"title":"Demo"}');
		const schema = { type: "object" };
		const result = await createOllamaChat(
			"https://ollama.example.com",
			"m",
			fetcher
		)<{ title: string }>("sys", "usr", schema);
		expect(result).toEqual({ title: "Demo" });
		expect(calls[0]?.url).toBe("https://ollama.example.com/api/chat");
		expect(JSON.parse(calls[0]?.init.body as string)).toEqual({
			model: "m",
			stream: false,
			think: false,
			format: schema,
			options: { temperature: 0 },
			messages: [
				{ role: "system", content: "sys" },
				{ role: "user", content: "usr" },
			],
		});
	});

	it("returns null for non-JSON content", async () => {
		const { fetcher } = fakeFetch("not json");
		expect(
			await createOllamaChat("https://x.example.com", "m", fetcher)(
				"s",
				"u",
				{}
			)
		).toBeNull();
	});

	it("rejects with the status when the error body is not JSON", async () => {
		const fetcher = (() =>
			Promise.resolve(
				new Response("<html>bad gateway</html>", { status: 502 })
			)) as unknown as typeof fetch;
		await expect(
			createOllamaChat("https://x.example.com", "m", fetcher)(
				"s",
				"u",
				{}
			)
		).rejects.toThrow("ollama chat 502");
	});
});
