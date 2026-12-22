import { describe, expect, it, vi } from "vitest";

import { handlePicturePost, type PicturePostDeps } from "./pictureHttp.ts";

const SECRET = "test-secret-value";
const URL_PICTURE = "https://example.com/chat/picture";
const KEY = "event:msg-42";
const BYTES = new Uint8Array([137, 80, 78, 71]);
const SMALL_MAX = 16;

function request(
	init: {
		auth?: string;
		type?: string;
		key?: string | null;
		body?: BodyInit | null;
		length?: string;
	} = {}
): Request {
	const headers: Record<string, string> = {
		authorization: init.auth ?? `Bearer ${SECRET}`,
		"content-type": init.type ?? "image/png",
	};
	if (init.key !== null)
		headers["x-source-key"] = encodeURIComponent(init.key ?? KEY);
	if (init.length !== undefined) headers["content-length"] = init.length;
	return new Request(URL_PICTURE, {
		method: "POST",
		headers,
		body: init.body === undefined ? BYTES : init.body,
	});
}

function deps(
	overrides: Partial<PicturePostDeps<string>> = {}
): PicturePostDeps<string> & {
	store: ReturnType<typeof vi.fn>;
	attach: ReturnType<typeof vi.fn>;
	discard: ReturnType<typeof vi.fn>;
} {
	return {
		secret: SECRET,
		limit: vi.fn(() => Promise.resolve(true)),
		store: vi.fn(() => Promise.resolve("file-1")),
		attach: vi.fn(() => Promise.resolve("attached" as const)),
		discard: vi.fn(() => Promise.resolve()),
		maxBytes: SMALL_MAX,
		...overrides,
	} as never;
}

describe("handlePicturePost: the shared gate", () => {
	it("answers 404 until the secret is set, and stores nothing", async () => {
		const options = deps({ secret: undefined });
		const response = await handlePicturePost(request(), options);
		expect(response.status).toBe(404);
		expect(options.store).not.toHaveBeenCalled();
	});
	it("answers 401 on a wrong bearer and stores nothing", async () => {
		const options = deps();
		const response = await handlePicturePost(
			request({ auth: "Bearer nope" }),
			options
		);
		expect(response.status).toBe(401);
		expect(options.store).not.toHaveBeenCalled();
	});
	it("answers 429 when rate limited and stores nothing", async () => {
		const options = deps({
			limit: vi.fn(() => Promise.resolve(false)),
		});
		const response = await handlePicturePost(request(), options);
		expect(response.status).toBe(429);
		expect(options.store).not.toHaveBeenCalled();
	});
});

describe("handlePicturePost: the request shape", () => {
	it("answers 400 for a type that is not an image the TV takes", async () => {
		const options = deps();
		const response = await handlePicturePost(
			request({ type: "text/plain" }),
			options
		);
		expect(response.status).toBe(400);
		expect(options.store).not.toHaveBeenCalled();
	});
	it("answers 400 when the source key is missing", async () => {
		const options = deps();
		const response = await handlePicturePost(
			request({ key: null }),
			options
		);
		expect(response.status).toBe(400);
		expect(options.store).not.toHaveBeenCalled();
	});
	it("answers 400 when the source key is not percent-decodable", async () => {
		const options = deps();
		const bad = new Request(URL_PICTURE, {
			method: "POST",
			headers: {
				authorization: `Bearer ${SECRET}`,
				"content-type": "image/png",
				"x-source-key": "%E0%A4%A",
			},
			body: BYTES,
		});
		const response = await handlePicturePost(bad, options);
		expect(response.status).toBe(400);
		expect(options.store).not.toHaveBeenCalled();
	});
	it("answers 400 for an empty body", async () => {
		const options = deps();
		const response = await handlePicturePost(
			request({ body: new Uint8Array() }),
			options
		);
		expect(response.status).toBe(400);
		expect(options.store).not.toHaveBeenCalled();
	});
	it("answers 413 from content-length alone, before it reads the body", async () => {
		const options = deps();
		const response = await handlePicturePost(
			request({ length: String(SMALL_MAX + 1) }),
			options
		);
		expect(response.status).toBe(413);
		expect(options.store).not.toHaveBeenCalled();
	});
	it("answers 413 when the real body is over the limit, whatever the header says", async () => {
		const options = deps();
		const response = await handlePicturePost(
			request({
				body: new Uint8Array(SMALL_MAX + 1),
				length: "3",
			}),
			options
		);
		expect(response.status).toBe(413);
		expect(options.store).not.toHaveBeenCalled();
	});
});

describe("handlePicturePost: storing and attaching", () => {
	it("stores the bytes with their type, attaches under the decoded key, and answers 200", async () => {
		const options = deps();
		const response = await handlePicturePost(request(), options);
		expect(response.status).toBe(200);
		expect(options.store).toHaveBeenCalledWith(
			expect.any(Uint8Array),
			"image/png"
		);
		expect(options.attach).toHaveBeenCalledWith(KEY, "file-1");
		expect(options.discard).not.toHaveBeenCalled();
	});
	it("answers 200 when the suggestion no longer wants a picture (the attach said so)", async () => {
		const options = deps({
			attach: vi.fn(() => Promise.resolve("unwanted" as const)),
		});
		const response = await handlePicturePost(request(), options);
		expect(response.status).toBe(200);
		expect(await response.text()).toBe("");
	});
	it("answers 400 when the stored blob is not an image the TV takes", async () => {
		const options = deps({
			attach: vi.fn(() => Promise.resolve("invalid" as const)),
		});
		const response = await handlePicturePost(request(), options);
		expect(response.status).toBe(400);
	});
	it("answers 500, deletes the stored file and never echoes the key when attaching throws", async () => {
		const options = deps({
			attach: vi.fn(() => Promise.reject(new Error(KEY))),
		});
		const response = await handlePicturePost(request(), options);
		expect(response.status).toBe(500);
		expect(options.discard).toHaveBeenCalledWith("file-1");
		expect(await response.text()).not.toContain(KEY);
	});
});
