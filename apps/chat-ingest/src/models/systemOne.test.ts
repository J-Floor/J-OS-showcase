import { describe, expect, it } from "vitest";

import { describeModelError } from "./errors.ts";
import { createSystemOne, type Question } from "./systemOne.ts";

const questions: Record<string, Question> = {
	gathering: { type: "noul", instructions: "Is this a gathering?" },
};

function fakeFetch(status: number, payload: unknown) {
	const calls: { url: string; init: RequestInit }[] = [];
	const fetcher = ((url: string, init: RequestInit) => {
		calls.push({ url, init });
		return Promise.resolve(
			new Response(JSON.stringify(payload), { status })
		);
	}) as unknown as typeof fetch;
	return { fetcher, calls };
}

describe("createSystemOne", () => {
	it("posts the state and questions and returns the answers", async () => {
		const { fetcher, calls } = fakeFetch(200, {
			model: "d1-2b-text",
			answers: { gathering: { type: "noul", noul: 0.93 } },
			usage: { input_tokens: 10, output_tokens: 0 },
		});
		const answers = await createSystemOne(
			"http://127.0.0.1:11434",
			"d1-2b-text",
			fetcher
		)("a message", questions);
		expect(answers._unsafeUnwrap()).toEqual({
			gathering: { type: "noul", noul: 0.93 },
		});
		expect(calls[0]?.url).toBe("http://127.0.0.1:11434/v1/systemone");
		expect(calls[0]?.init.method).toBe("POST");
		expect(JSON.parse(calls[0]?.init.body as string)).toEqual({
			model: "d1-2b-text",
			state: "a message",
			questions,
			keep_alive: "10m",
		});
	});

	it("fails with the status and server error, not the state text", async () => {
		const { fetcher } = fakeFetch(400, { error: "bad question" });
		const result = await createSystemOne(
			"http://127.0.0.1:11434",
			"m",
			fetcher
		)("secret chat text", questions);
		const message = describeModelError(result._unsafeUnwrapErr());
		expect(message).toContain("400");
		expect(message).toContain("bad question");
		expect(message).not.toContain("secret chat text");
	});

	it("maps a rejected fetch to a request error with its message", async () => {
		const fetcher = (() =>
			Promise.reject(
				new Error("fetch failed")
			)) as unknown as typeof fetch;
		const result = await createSystemOne(
			"http://127.0.0.1:11434",
			"m",
			fetcher
		)("s", questions);
		expect(result._unsafeUnwrapErr()).toEqual({
			kind: "request",
			service: "systemone",
			message: "fetch failed",
		});
	});

	it("still fails with the status when the error body is not JSON", async () => {
		const fetcher = (() =>
			Promise.resolve(
				new Response("<html>bad gateway</html>", { status: 502 })
			)) as unknown as typeof fetch;
		const result = await createSystemOne(
			"http://127.0.0.1:11434",
			"m",
			fetcher
		)("s", questions);
		expect(describeModelError(result._unsafeUnwrapErr())).toBe(
			"systemone 502: no answers"
		);
	});
});
