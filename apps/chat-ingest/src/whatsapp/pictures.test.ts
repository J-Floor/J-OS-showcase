import { mkdtempSync, readFileSync, statSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { PICTURE_MAX_BYTES } from "../contract.ts";
import { pictureFileName } from "../pictureFiles.ts";

import { keepPicture, keepPictures } from "./pictures.ts";
import type { RawMessage } from "./toStoredMessage.ts";

const ID = "img-1";

function raw(
	kind: string,
	fields: Record<string, unknown>,
	id = ID
): RawMessage {
	return {
		key: {
			remoteJid: "group@example.com",
			id,
			participant: "member@example.com",
			fromMe: false,
		},
		pushName: "Ada Example",
		messageTimestamp: 1_790_000_000,
		message: { [kind]: { mimetype: "image/jpeg", ...fields } },
	};
}

async function* chunks(...sizes: number[]): AsyncGenerator<Uint8Array> {
	for (const size of sizes) {
		await Promise.resolve();
		yield new Uint8Array(size).fill(7);
	}
}

function deps(download: () => Promise<AsyncIterable<Uint8Array>>) {
	const directory = mkdtempSync(join(tmpdir(), "pictures-"));
	const setPicture = vi.fn();
	return {
		directory,
		setPicture,
		download: vi.fn(download),
		store: { setPicture },
	};
}

describe("keepPicture", () => {
	it("keeps a captioned picture as a file named by a hash of its id, mode 600", async () => {
		const bytes = deps(() => Promise.resolve(chunks(3, 2)));
		const outcome = await keepPicture(
			raw("imageMessage", { caption: "Demo night" }),
			bytes
		);
		const name = pictureFileName(ID);
		expect(outcome).toBe("kept");
		expect(name).not.toContain(ID);
		const path = join(bytes.directory, name);
		expect(readFileSync(path)).toHaveLength(5);
		expect(statSync(path).mode & 0o777).toBe(0o600);
		expect(bytes.setPicture).toHaveBeenCalledWith(ID, {
			file: name,
			type: "image/jpeg",
		});
	});
	it("skips a picture without a caption and never downloads it", async () => {
		const fixture = deps(() => Promise.resolve(chunks(1)));
		expect(await keepPicture(raw("imageMessage", {}), fixture)).toBe(
			"skipped"
		);
		expect(fixture.download).not.toHaveBeenCalled();
	});
	it.each(["videoMessage", "documentMessage"])("skips a %s", async (kind) => {
		const fixture = deps(() => Promise.resolve(chunks(1)));
		expect(
			await keepPicture(raw(kind, { caption: "Demo night" }), fixture)
		).toBe("skipped");
		expect(fixture.download).not.toHaveBeenCalled();
	});
	it("skips a type the app does not take", async () => {
		const fixture = deps(() => Promise.resolve(chunks(1)));
		expect(
			await keepPicture(
				raw("imageMessage", { caption: "x", mimetype: "image/heic" }),
				fixture
			)
		).toBe("skipped");
		expect(fixture.download).not.toHaveBeenCalled();
	});
	it("keeps a picture of exactly 8 MiB", async () => {
		const fixture = deps(() => Promise.resolve(chunks(PICTURE_MAX_BYTES)));
		expect(
			await keepPicture(raw("imageMessage", { caption: "x" }), fixture)
		).toBe("kept");
	});
	it("refuses a picture over 8 MiB: no file, no record", async () => {
		const fixture = deps(() =>
			Promise.resolve(chunks(PICTURE_MAX_BYTES, 1))
		);
		expect(
			await keepPicture(raw("imageMessage", { caption: "x" }), fixture)
		).toBe("failed");
		expect(existsSync(join(fixture.directory, pictureFileName(ID)))).toBe(
			false
		);
		expect(fixture.setPicture).not.toHaveBeenCalled();
	});
	it("counts a failed download without throwing", async () => {
		const fixture = deps(() => Promise.reject(new Error("cdn gone")));
		expect(
			await keepPicture(raw("imageMessage", { caption: "x" }), fixture)
		).toBe("failed");
		expect(fixture.setPicture).not.toHaveBeenCalled();
	});
});

describe("keepPictures", () => {
	it("tallies what happened to each picture", async () => {
		const fixture = deps(() => Promise.resolve(chunks(4)));
		const tally = await keepPictures(
			[
				raw("imageMessage", { caption: "a" }, "p1"),
				raw("imageMessage", {}, "p2"),
				raw("videoMessage", { caption: "b" }, "p3"),
			],
			fixture
		);
		expect(tally).toEqual({ kept: 1, skipped: 2, failed: 0 });
	});
});

describe("view-once and slow pictures", () => {
	it("never keeps a view-once image as a picture", async () => {
		const fixture = deps(() => Promise.resolve(chunks(1)));
		expect(
			await keepPicture(
				raw("imageMessage", { caption: "Demo night", viewOnce: true }),
				fixture
			)
		).toBe("skipped");
		expect(fixture.download).not.toHaveBeenCalled();
	});
	it("never keeps a view-once image wrapped in viewOnceMessageV2", async () => {
		const fixture = deps(() => Promise.resolve(chunks(1)));
		const wrapped: RawMessage = {
			...raw("imageMessage", {}),
			message: {
				viewOnceMessageV2: {
					message: {
						imageMessage: {
							mimetype: "image/jpeg",
							caption: "Demo night",
						},
					},
				},
			},
		};
		expect(await keepPicture(wrapped, fixture)).toBe("skipped");
		expect(fixture.download).not.toHaveBeenCalled();
	});
	it("counts a picture that takes over 60 seconds as failed, and the next one still goes", async () => {
		vi.useFakeTimers();
		try {
			const downloads = [
				() => new Promise<AsyncIterable<Uint8Array>>(() => null),
				() => Promise.resolve(chunks(4)),
			];
			const fixture = deps(
				() =>
					downloads.shift()?.() ??
					Promise.reject(new Error("no more"))
			);
			const tally = keepPictures(
				[
					raw("imageMessage", { caption: "a" }, "p1"),
					raw("imageMessage", { caption: "b" }, "p2"),
				],
				fixture
			);
			await vi.advanceTimersByTimeAsync(60_000);
			expect(await tally).toEqual({ kept: 1, skipped: 0, failed: 1 });
			expect(fixture.download).toHaveBeenCalledTimes(2);
		} finally {
			vi.useRealTimers();
		}
	});
});
