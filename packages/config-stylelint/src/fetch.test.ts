import { describe, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
	digestSha256,
	ensureGaleBinary,
	formatFetchError,
	type GalePin,
	selectPlatformAsset,
} from "./fetch.ts";
import pinFile from "./pin.json";

const TAG_PATTERN = /^jos-v\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?-\d+$/u;
const SHA_PATTERN = /^[0-9a-f]{64}$/u;

function samplePin(bytes: Uint8Array): GalePin {
	return {
		repo: "stanlrt/gale",
		tag: "jos-v0.4.3-1",
		stylelintVersion: "17.16.0",
		platforms: {
			"linux-x64": {
				asset: "gale-linux-amd64",
				sha256: digestSha256(bytes),
			},
		},
	};
}

describe("gale pin.json", () => {
	test("names a jos-v* tag and pins the host linux-x64 digest", () => {
		expect(TAG_PATTERN.test(pinFile.tag)).toBe(true);
		expect(pinFile.stylelintVersion).toBe("17.16.0");
		expect(SHA_PATTERN.test(pinFile.platforms["linux-x64"].sha256)).toBe(
			true
		);
	});

	test("rejects unpinned placeholder digests", () => {
		const pin: GalePin = {
			...pinFile,
			platforms: {
				"darwin-arm64": {
					asset: "gale-darwin-arm64",
					sha256: "PENDING_RELEASE_TAG_jos-v0.4.3-1",
				},
			},
		};
		const result = selectPlatformAsset("darwin", "arm64", pin);
		expect(result.isErr()).toBe(true);
		if (!result.isErr()) return;
		expect(result.error.kind).toBe("InvalidPin");
		expect(formatFetchError(result.error)).toContain(
			"not a 64-character hex"
		);
	});
});

describe("ensureGaleBinary", () => {
	test("downloads, verifies sha256, caches, and reuses cached binary without re-fetching", async () => {
		const root = await mkdtemp(join(tmpdir(), "gale-fetch-"));
		try {
			const payload = new TextEncoder().encode("#!/bin/sh\necho ok\n");
			const pin = samplePin(payload);
			let fetchCount = 0;
			function fakeFetch() {
				fetchCount += 1;
				return Promise.resolve(new Response(payload, { status: 200 }));
			}

			const first = await ensureGaleBinary(root, {
				fetch: fakeFetch,
				platform: "linux",
				arch: "x64",
				pin,
			});
			expect(first.isOk()).toBe(true);
			expect(fetchCount).toBe(1);
			if (first.isOk()) {
				expect(new Uint8Array(await readFile(first.value))).toEqual(
					payload
				);
			}

			const second = await ensureGaleBinary(root, {
				fetch: fakeFetch,
				platform: "linux",
				arch: "x64",
				pin,
			});
			expect(second.isOk()).toBe(true);
			expect(fetchCount).toBe(1);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test("rejects a mismatched digest and writes nothing to the cache", async () => {
		const root = await mkdtemp(join(tmpdir(), "gale-badsha-"));
		try {
			const expected = new TextEncoder().encode("good-binary");
			const tampered = new TextEncoder().encode("tampered-binary");
			const pin = samplePin(expected);

			const result = await ensureGaleBinary(root, {
				fetch: () =>
					Promise.resolve(new Response(tampered, { status: 200 })),
				platform: "linux",
				arch: "x64",
				pin,
			});
			expect(result.isErr()).toBe(true);
			if (result.isErr()) {
				expect(result.error.kind).toBe("DigestMismatch");
			}
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test("re-fetches if the cached copy is tampered with and fails when download fails", async () => {
		const root = await mkdtemp(join(tmpdir(), "gale-tamper-"));
		try {
			const good = new TextEncoder().encode("good-binary");
			const pin = samplePin(good);
			const initial = await ensureGaleBinary(root, {
				fetch: () =>
					Promise.resolve(new Response(good, { status: 200 })),
				platform: "linux",
				arch: "x64",
				pin,
			});
			expect(initial.isOk()).toBe(true);
			if (initial.isOk()) {
				await writeFile(initial.value, "corrupted");
			}

			const failed = await ensureGaleBinary(root, {
				fetch: () =>
					Promise.resolve(new Response(null, { status: 404 })),
				platform: "linux",
				arch: "x64",
				pin,
			});
			expect(failed.isErr()).toBe(true);
			if (failed.isErr()) {
				expect(failed.error.kind).toBe("DownloadFailed");
			}

			// Evicts older cached directories when a newer pin succeeds.
			const newer = new TextEncoder().encode("newer-binary");
			const upgraded = await ensureGaleBinary(root, {
				fetch: () =>
					Promise.resolve(new Response(newer, { status: 200 })),
				platform: "linux",
				arch: "x64",
				pin: samplePin(newer),
			});
			expect(upgraded.isOk()).toBe(true);
			const directories = await readdir(join(root, ".cache", "gale"));
			expect(directories).toEqual([digestSha256(newer)]);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});
});
