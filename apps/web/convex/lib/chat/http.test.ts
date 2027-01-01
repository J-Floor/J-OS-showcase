import { describe, expect, it, vi } from "vitest";

import {
	type ChatFeedbackGetDeps,
	handleChatFeedbackGet,
	handleChatPost,
} from "./http.ts";

const SECRET = "test-secret-value";
const okBody = { suggestions: [] };

function request(body: unknown, auth = `Bearer ${SECRET}`): Request {
	return new Request("https://example.com/chat/suggestions", {
		method: "POST",
		headers: { authorization: auth, "content-type": "application/json" },
		body: JSON.stringify(body),
	});
}

function deps(overrides: Partial<Parameters<typeof handleChatPost>[1]> = {}) {
	return {
		secret: SECRET,
		limit: vi.fn(() => Promise.resolve(true)),
		apply: vi.fn(() => Promise.resolve()),
		parse: (value: unknown) =>
			value && typeof value === "object" && "suggestions" in value
				? value
				: null,
		...overrides,
	};
}

describe("handleChatPost", () => {
	it("answers 404 when the secret is not configured", async () => {
		const response = await handleChatPost(
			request(okBody),
			deps({ secret: undefined })
		);
		expect(response.status).toBe(404);
	});
	it("answers 401 on a wrong secret and does not apply", async () => {
		const options = deps();
		const response = await handleChatPost(
			request(okBody, "Bearer nope"),
			options
		);
		expect(response.status).toBe(401);
		expect(options.apply).not.toHaveBeenCalled();
	});
	it("answers 429 when rate limited", async () => {
		const options = deps({ limit: vi.fn(() => Promise.resolve(false)) });
		const response = await handleChatPost(request(okBody), options);
		expect(response.status).toBe(429);
		expect(options.apply).not.toHaveBeenCalled();
	});
	it("answers 400 on a body that does not validate", async () => {
		const options = deps();
		const response = await handleChatPost(request({ nope: true }), options);
		expect(response.status).toBe(400);
		expect(options.apply).not.toHaveBeenCalled();
	});
	it("answers 400 on a body that is not JSON", async () => {
		const bad = new Request("https://example.com/chat/suggestions", {
			method: "POST",
			headers: { authorization: `Bearer ${SECRET}` },
			body: "{not json",
		});
		const response = await handleChatPost(bad, deps());
		expect(response.status).toBe(400);
	});
	it("answers 413 on an oversized body", async () => {
		const options = deps();
		const response = await handleChatPost(
			request({ suggestions: [], pad: "x".repeat(3_000_000) }),
			options
		);
		expect(response.status).toBe(413);
		expect(options.apply).not.toHaveBeenCalled();
	});
	it("applies a valid body and answers 200", async () => {
		const options = deps();
		const response = await handleChatPost(request(okBody), options);
		expect(response.status).toBe(200);
		expect(options.apply).toHaveBeenCalledWith(okBody);
	});
	it("answers 500 so the bot retries, and logs only a fixed line, when apply throws", async () => {
		const [log, error, warn] = (["log", "error", "warn"] as const).map(
			(method) => vi.spyOn(console, method).mockImplementation(() => {})
		);
		const options = deps({
			apply: vi.fn(() => Promise.reject(new Error("secret chat text"))),
		});
		const response = await handleChatPost(request(okBody), options);
		expect(response.status).toBe(500);
		expect(error.mock.calls).toEqual([["[chat-ingest] apply failed"]]);
		expect(log).not.toHaveBeenCalled();
		expect(warn).not.toHaveBeenCalled();
		vi.restoreAllMocks();
	});
});

function feedbackRequest(
	query = "",
	auth: string | null = `Bearer ${SECRET}`
): Request {
	const headers: Record<string, string> = {};
	if (auth !== null) headers.authorization = auth;
	return new Request(`https://example.com/chat/feedback${query}`, {
		method: "GET",
		headers,
	});
}

function feedbackDeps(
	overrides: Partial<ChatFeedbackGetDeps> = {}
): ChatFeedbackGetDeps {
	return {
		secret: SECRET,
		limit: vi.fn(() => Promise.resolve(true)),
		load: vi.fn(() =>
			Promise.resolve({
				feedback: [],
				partnerVenues: ["Impact Hub Zürich"],
			})
		),
		...overrides,
	};
}

describe("handleChatFeedbackGet", () => {
	it("enforces chatGate: 404 when unset, 401 on bad bearer, 429 when rate limited", async () => {
		const noSecret = await handleChatFeedbackGet(
			feedbackRequest(),
			feedbackDeps({ secret: undefined })
		);
		expect(noSecret.status).toBe(404);
		const badBearer = await handleChatFeedbackGet(
			feedbackRequest("", "Bearer wrong"),
			feedbackDeps()
		);
		expect(badBearer.status).toBe(401);
		const limited = await handleChatFeedbackGet(
			feedbackRequest(),
			feedbackDeps({ limit: vi.fn(() => Promise.resolve(false)) })
		);
		expect(limited.status).toBe(429);
	});

	it("passes parsed since timestamp and returns JSON payload", async () => {
		const options = feedbackDeps();
		const response = await handleChatFeedbackGet(
			feedbackRequest("?since=12345"),
			options
		);
		expect(response.status).toBe(200);
		expect(options.load).toHaveBeenCalledWith(12345);
		expect(await response.json()).toEqual({
			feedback: [],
			partnerVenues: ["Impact Hub Zürich"],
		});
	});
});
