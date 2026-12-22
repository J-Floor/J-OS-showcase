import { afterEach, expect, test, vi } from "vitest";

import { uploadPictureFile } from "./pictureUpload.ts";
import { UPLOAD_FAILED } from "./postFile.ts";

afterEach(() => {
	vi.unstubAllGlobals();
});

const file = new File(["bytes"], "sample.png", { type: "image/png" });

test("a chosen file posts to the upload address and returns the stored id", async () => {
	const fetched = vi.fn(() =>
		Promise.resolve(Response.json({ storageId: "stored1" }))
	);
	vi.stubGlobal("fetch", fetched);
	const result = await uploadPictureFile(
		file,
		Promise.resolve("https://upload.example/one")
	);
	expect(result._unsafeUnwrap()).toBe("stored1");
	expect(fetched).toHaveBeenCalledWith(
		"https://upload.example/one",
		expect.objectContaining({ method: "POST" })
	);
});

test("no upload address gives the upload failure message", async () => {
	vi.stubGlobal("fetch", vi.fn());
	const result = await uploadPictureFile(
		file,
		Promise.reject(new Error("offline"))
	);
	expect(result._unsafeUnwrapErr().message).toBe(UPLOAD_FAILED);
});

test("a refused post gives the upload failure message", async () => {
	vi.stubGlobal(
		"fetch",
		vi.fn(() => Promise.resolve(new Response("no", { status: 500 })))
	);
	const result = await uploadPictureFile(
		file,
		Promise.resolve("https://upload.example/two")
	);
	expect(result._unsafeUnwrapErr().message).toBe(UPLOAD_FAILED);
});
