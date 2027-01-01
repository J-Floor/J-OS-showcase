import { describe, expect, it, vi } from "vitest";

import {
	describePostError,
	fetchFeedback,
	postJson,
	postPicture,
} from "./post.ts";

const OK = 200;
const BAD_REQUEST = 400;
const UNAVAILABLE = 503;
const TOO_MANY_REQUESTS = 429;

function reply(status: number): Response {
	return new Response("secret chat body", { status });
}

describe("postJson", () => {
	it("sends the bearer secret and the JSON body", async () => {
		const fetcher = vi.fn(() => Promise.resolve(reply(OK)));
		await postJson("https://x.example.com/a", "s3", { a: 1 }, { fetcher });
		expect(fetcher).toHaveBeenCalledWith("https://x.example.com/a", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				authorization: "Bearer s3",
			},
			body: '{"a":1}',
			signal: expect.any(AbortSignal) as AbortSignal,
		});
	});
	it("retries a 503 with backoff then succeeds", async () => {
		const fetcher = vi
			.fn()
			.mockResolvedValueOnce(reply(UNAVAILABLE))
			.mockRejectedValueOnce(new Error("down"))
			.mockResolvedValueOnce(reply(OK));
		const sleep = vi.fn(() => Promise.resolve());
		await postJson("https://x.example.com/a", "s", {}, { fetcher, sleep });
		expect(fetcher).toHaveBeenCalledTimes(3);
		expect(sleep.mock.calls).toEqual([[2000], [8000]]);
	});
	it("retries a 429", async () => {
		const fetcher = vi
			.fn()
			.mockResolvedValueOnce(reply(TOO_MANY_REQUESTS))
			.mockResolvedValueOnce(reply(OK));
		const sleep = vi.fn(() => Promise.resolve());
		await postJson("https://x.example.com/a", "s", {}, { fetcher, sleep });
		expect(fetcher).toHaveBeenCalledTimes(2);
	});
	it("retries a timed-out attempt as a network error", async () => {
		const fetcher = vi
			.fn()
			.mockRejectedValueOnce(
				new DOMException("The operation timed out.", "TimeoutError")
			)
			.mockResolvedValueOnce(reply(OK));
		const sleep = vi.fn(() => Promise.resolve());
		await postJson("https://x.example.com/a", "s", {}, { fetcher, sleep });
		expect(fetcher).toHaveBeenCalledTimes(2);
	});
	it("makes 4 attempts by default", async () => {
		const fetcher = vi.fn(() => Promise.resolve(reply(UNAVAILABLE)));
		const sleep = vi.fn(() => Promise.resolve());
		const result = await postJson(
			"https://x.example.com/a",
			"s",
			{},
			{ fetcher, sleep }
		);
		expect(describePostError(result._unsafeUnwrapErr())).toContain(
			"after 4 attempts"
		);
		expect(sleep.mock.calls).toEqual([[2000], [8000], [32_000]]);
	});
	it("fails on a 400 without retrying", async () => {
		const fetcher = vi.fn(() => Promise.resolve(reply(BAD_REQUEST)));
		const sleep = vi.fn(() => Promise.resolve());
		const result = await postJson(
			"https://x.example.com/a",
			"s",
			{},
			{ fetcher, sleep }
		);
		expect(result._unsafeUnwrapErr()).toEqual({
			kind: "rejected",
			status: 400,
		});
		expect(describePostError(result._unsafeUnwrapErr())).toContain(
			"status 400"
		);
		expect(fetcher).toHaveBeenCalledTimes(1);
		expect(sleep).not.toHaveBeenCalled();
	});
	it("gives up after the attempts with the status only", async () => {
		const fetcher = vi.fn(() => Promise.resolve(reply(UNAVAILABLE)));
		const sleep = vi.fn(() => Promise.resolve());
		const result = await postJson(
			"https://x.example.com/a",
			"s",
			{},
			{ fetcher, sleep, attempts: 3 }
		);
		const message = describePostError(result._unsafeUnwrapErr());
		expect(message).toBe("POST failed with status 503 after 3 attempts");
		expect(message).not.toContain("secret chat body");
		expect(fetcher).toHaveBeenCalledTimes(3);
		expect(sleep.mock.calls).toEqual([[2000], [8000]]);
	});
});

describe("postPicture", () => {
	it("sends the bytes with their type and the encoded source key", async () => {
		const fetcher = vi.fn(() => Promise.resolve(reply(OK)));
		const bytes = new Uint8Array([1, 2, 3]);
		await postPicture(
			"https://x.example.com/chat/picture",
			"s3",
			{
				bytes,
				contentType: "image/webp",
				sourceKey: "event:https://luma.com/sample-event",
			},
			{ fetcher }
		);
		const [url, init] = fetcher.mock.calls[0] as unknown as [
			string,
			RequestInit,
		];
		expect(url).toBe("https://x.example.com/chat/picture");
		expect(init.method).toBe("POST");
		expect(init.headers).toEqual({
			"content-type": "image/webp",
			authorization: "Bearer s3",
			"x-source-key": encodeURIComponent(
				"event:https://luma.com/sample-event"
			),
		});
		expect(init.body).toEqual(bytes);
	});
	it("does not retry a 400 from the picture route", async () => {
		const fetcher = vi.fn(() => Promise.resolve(reply(BAD_REQUEST)));
		const result = await postPicture(
			"https://x.example.com/chat/picture",
			"s",
			{
				bytes: new Uint8Array([1]),
				contentType: "image/png",
				sourceKey: "event:x",
			},
			{ fetcher, sleep: () => Promise.resolve() }
		);
		expect(result._unsafeUnwrapErr()).toEqual({
			kind: "rejected",
			status: 400,
		});
		expect(fetcher).toHaveBeenCalledTimes(1);
	});
});

describe("fetchFeedback", () => {
	it("fetches feedback JSON with bearer auth and fails open on network or HTTP errors", async () => {
		const okFetcher = vi.fn(() =>
			Promise.resolve(
				new Response(
					JSON.stringify({
						feedback: [],
						partnerVenues: ["Impact Hub Zürich"],
					}),
					{ status: 200 }
				)
			)
		);
		const okResult = await fetchFeedback(
			"https://x.example.com/chat/feedback?since=0",
			"sec",
			{ fetcher: okFetcher }
		);
		expect(okResult._unsafeUnwrap()).toEqual({
			feedback: [],
			partnerVenues: ["Impact Hub Zürich"],
		});
		const [, init] = okFetcher.mock.calls[0] as unknown as [
			string,
			RequestInit,
		];
		expect(init.method).toBe("GET");
		expect(init.headers).toEqual({ authorization: "Bearer sec" });

		const failResult = await fetchFeedback(
			"https://x.example.com/chat/feedback?since=0",
			"sec",
			{
				fetcher: vi.fn(() => Promise.reject(new Error("offline"))),
			}
		);
		expect(failResult.isErr()).toBe(true);
	});
});
