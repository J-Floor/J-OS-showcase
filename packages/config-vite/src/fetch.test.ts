import { afterEach, describe, expect, test } from "bun:test";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { sha256Hex } from "@j-os/native";

import {
	cachedBinaryPath,
	describeRunnerFetchError,
	ensureTurboTestBinary,
	resolvePlatformBinary,
	type RunnerPin,
} from "./fetch.ts";

const temporaryRoots: string[] = [];

function makeTemporaryRoot(): string {
	const root = mkdtempSync(path.join(tmpdir(), "jos-turbo-test-fetch-"));
	temporaryRoots.push(root);
	return root;
}

afterEach(() => {
	while (temporaryRoots.length > 0) {
		const directory = temporaryRoots.pop();
		if (directory !== undefined) {
			rmSync(directory, { recursive: true, force: true });
		}
	}
});

describe("turbo-test binary pin resolution", () => {
	test("fails closed on unsupported platform or malformed digest", () => {
		const pin: RunnerPin = {
			repo: "stanlrt/turbo-test",
			tag: "jos-v0.8.10-1",
			platforms: {
				"linux-x64": {
					asset: "turbo-test-linux-x64",
					sha256: "not-a-digest",
				},
			},
		};
		const missing = resolvePlatformBinary("freebsd", "x64", pin);
		expect(missing.isErr()).toBe(true);
		if (missing.isErr()) {
			expect(describeRunnerFetchError(missing.error)).toContain(
				"freebsd-x64"
			);
		}

		const badDigest = resolvePlatformBinary("linux", "x64", pin);
		expect(badDigest.isErr()).toBe(true);
		if (badDigest.isErr()) {
			expect(badDigest.error.kind).toBe("InvalidDigest");
		}
	});

	test("downloads, verifies digest, caches, and reuses cached binary without re-fetching", async () => {
		const root = makeTemporaryRoot();
		const payload = new TextEncoder().encode("#!/bin/sh\necho ok\n");
		const digest = sha256Hex(payload);
		const pin: RunnerPin = {
			repo: "stanlrt/turbo-test",
			tag: "jos-v0.8.10-1",
			platforms: {
				"linux-x64": { asset: "turbo-test-linux-x64", sha256: digest },
			},
		};

		let fetchCount = 0;
		function stubFetch(): Promise<Response> {
			fetchCount += 1;
			return Promise.resolve(new Response(payload, { status: 200 }));
		}

		const first = await ensureTurboTestBinary(root, {
			fetch: stubFetch,
			platform: "linux",
			arch: "x64",
			pin,
		});
		expect(first.isOk()).toBe(true);
		expect(fetchCount).toBe(1);
		if (first.isOk()) {
			expect(readFileSync(first.value, "utf8")).toBe(
				"#!/bin/sh\necho ok\n"
			);
		}

		const second = await ensureTurboTestBinary(root, {
			fetch: stubFetch,
			platform: "linux",
			arch: "x64",
			pin,
		});
		expect(second.isOk()).toBe(true);
		expect(fetchCount).toBe(1);
	});

	test("fails closed on digest mismatch and refuses tampered cached bytes", async () => {
		const root = makeTemporaryRoot();
		const expectedPayload = new TextEncoder().encode("good-binary");
		const digest = sha256Hex(expectedPayload);
		const pin: RunnerPin = {
			repo: "stanlrt/turbo-test",
			tag: "jos-v0.8.10-1",
			platforms: {
				"linux-x64": { asset: "turbo-test-linux-x64", sha256: digest },
			},
		};

		// Plant tampered bytes in cache; fetcher must reject them and re-verify download.
		const cachePath = cachedBinaryPath(root, digest, "linux");
		mkdirSync(path.dirname(cachePath), { recursive: true });
		writeFileSync(cachePath, "tampered-bytes");

		const badDownload = await ensureTurboTestBinary(root, {
			fetch: () =>
				Promise.resolve(new Response("still-wrong", { status: 200 })),
			platform: "linux",
			arch: "x64",
			pin,
		});
		expect(badDownload.isErr()).toBe(true);
		if (badDownload.isErr()) {
			expect(badDownload.error.kind).toBe("DigestMismatch");
		}
	});

	test("fails closed on HTTP error and evicts stale cache entries on update", async () => {
		const root = makeTemporaryRoot();
		const payload = new TextEncoder().encode("fresh-win-binary");
		const digest = sha256Hex(payload);
		const staleDirectory = path.join(
			root,
			".cache",
			"turbo-test",
			"old-sha"
		);
		mkdirSync(staleDirectory, { recursive: true });
		writeFileSync(path.join(staleDirectory, "turbo-test.exe"), "stale");

		const pin: RunnerPin = {
			repo: "stanlrt/turbo-test",
			tag: "jos-v0.8.10-1",
			platforms: {
				"win32-x64": {
					asset: "turbo-test-win32-x64.exe",
					sha256: digest,
				},
			},
		};

		const httpFailure = await ensureTurboTestBinary(root, {
			fetch: () =>
				Promise.resolve(new Response("missing", { status: 404 })),
			platform: "win32",
			arch: "x64",
			pin,
		});
		expect(httpFailure.isErr()).toBe(true);
		if (httpFailure.isErr()) {
			expect(httpFailure.error.kind).toBe("DownloadFailed");
		}
		expect(existsSync(staleDirectory)).toBe(true);

		const installed = await ensureTurboTestBinary(root, {
			fetch: () =>
				Promise.resolve(new Response(payload, { status: 200 })),
			platform: "win32",
			arch: "x64",
			pin,
		});
		expect(installed.isOk()).toBe(true);
		if (installed.isOk()) {
			expect(installed.value.endsWith("turbo-test.exe")).toBe(true);
		}
		expect(existsSync(staleDirectory)).toBe(false);
	});
});
