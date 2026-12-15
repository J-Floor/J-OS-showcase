import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
	checkSha,
	describeFetchError,
	fetchBinary,
	type Pin,
	resolveTarget,
	sha256Hex,
} from "./fetch.ts";
import pinFile from "./pin.json";

const encoder = new TextEncoder();
const BODY = encoder.encode("fake tsrs-lint binary");
const WRONG = encoder.encode("tampered tsrs-lint binary");
const BODY_SHA = new Bun.CryptoHasher("sha256").update(BODY).digest("hex");
const MODE_MASK = 0o777;
const EXECUTABLE = 0o755;
const STALE_SHA = "a".repeat(64);
const URL_PREFIX = "https://github.com/o/r/releases/download/t/";

const PIN: Pin = {
	repo: "o/r",
	tag: "t",
	platforms: {
		"linux-x64": { asset: "tsrs-lint-linux-amd64", sha256: BODY_SHA },
		"darwin-arm64": { asset: "tsrs-lint-darwin-arm64", sha256: BODY_SHA },
		"win32-x64": { asset: "tsrs-lint-windows-amd64.exe", sha256: BODY_SHA },
	},
};

let root = "";

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "tsrs-lint-fetch-test-"));
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

/** Where the binary for `sha` is cached under the test's root. */
function cachedAt(sha: string): string {
	return join(root, ".cache", "tsrs-lint", sha, "tsrs-lint");
}

/** A fake fetch that answers every call with `body` and records the URLs. */
function serving(body: Uint8Array, status = 200) {
	const urls: string[] = [];
	function fake(url: string): Promise<Response> {
		urls.push(url);
		return Promise.resolve(new Response(body.slice(), { status }));
	}
	return { fake, urls };
}

/** A fake fetch whose request never reaches the network. */
function offline() {
	return {
		fake: (): Promise<Response> => Promise.reject(new Error("offline")),
	};
}

function deps(fake: (url: string) => Promise<Response>) {
	return { fetch: fake, platform: "linux", arch: "x64", pin: PIN };
}

describe("resolveTarget", () => {
	test("maps linux x64 to its asset and pinned sha", () => {
		const target = resolveTarget("linux", "x64", PIN);

		expect(target.isOk() && target.value).toEqual({
			asset: "tsrs-lint-linux-amd64",
			sha: BODY_SHA,
		});
	});

	test.each([
		[
			"linux",
			"x64",
			"tsrs-lint-linux-amd64",
			"461019018925bd8444a58b3dee32689d2fc3fdf9189485eecc7fddcd379b2235",
		],
		[
			"linux",
			"arm64",
			"tsrs-lint-linux-arm64",
			"a2d91d96271a98ceddbfed68c037bde411dc9cbe9fcaeeb205a5c474f213392e",
		],
		[
			"darwin",
			"arm64",
			"tsrs-lint-darwin-arm64",
			"76a17deaea733c48f8ae7d2243baf4de4d656cbbdfd6de472344ba61761d99eb",
		],
		[
			"darwin",
			"x64",
			"tsrs-lint-darwin-amd64",
			"83a41dff7931d647c0b849f2d6c0f0098724d6180b4d0485b3d36f06442675fe",
		],
		[
			"win32",
			"x64",
			"tsrs-lint-windows-amd64.exe",
			"e6eac5d9c99675ea7013af58747d2cc70644fac127c4c725155a5fc5edcbb2c1",
		],
		[
			"win32",
			"arm64",
			"tsrs-lint-windows-arm64.exe",
			"6c7d0b0bbdb29e58855596651b18b77a8c177d7b65d32c30fab4c6b64f974b33",
		],
	])("maps %s %s to %s in the real pin", (platform, arch, asset, sha) => {
		const target = resolveTarget(platform, arch, pinFile);

		expect(target.isOk() && target.value).toEqual({ asset, sha });
	});

	test("refuses a platform with no pinned binary", () => {
		const target = resolveTarget("freebsd", "x64", PIN);

		expect(target.isErr() && target.error.kind).toBe("UnsupportedPlatform");
	});
});

describe("sha256Hex", () => {
	test("hashes bytes to lowercase hex", () => {
		expect(sha256Hex(encoder.encode("abc"))).toBe(
			"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
		);
	});
});

describe("checkSha", () => {
	test("accepts bytes whose hash matches", () => {
		expect(checkSha(BODY, BODY_SHA, "u").isOk()).toBe(true);
	});

	test("names both the expected and the actual hash on a mismatch", () => {
		const checked = checkSha(WRONG, BODY_SHA, "u");

		expect(checked.isErr() && describeFetchError(checked.error)).toContain(
			BODY_SHA
		);
		expect(checked.isErr() && describeFetchError(checked.error)).toContain(
			sha256Hex(WRONG)
		);
	});
});

describe("fetchBinary", () => {
	test("downloads, verifies and caches the binary as executable", async () => {
		const { fake, urls } = serving(BODY);

		const fetched = await fetchBinary(root, deps(fake));

		const expected = cachedAt(BODY_SHA);
		expect(fetched.isOk() && fetched.value).toBe(expected);
		expect(urls).toEqual([`${URL_PREFIX}tsrs-lint-linux-amd64`]);
		expect(await Bun.file(expected).bytes()).toEqual(BODY);
		expect(statSync(expected).mode & MODE_MASK).toBe(EXECUTABLE);
	});

	test("reuses a cached binary whose hash matches, without downloading", async () => {
		const { fake, urls } = serving(WRONG);
		const cached = cachedAt(BODY_SHA);
		await Bun.write(cached, BODY);

		const fetched = await fetchBinary(root, deps(fake));

		expect(fetched.isOk() && fetched.value).toBe(cached);
		expect(urls).toEqual([]);
	});

	test("replaces a corrupt cached binary with the verified download", async () => {
		const { fake, urls } = serving(BODY);
		const cached = cachedAt(BODY_SHA);
		await Bun.write(cached, WRONG);

		const fetched = await fetchBinary(root, deps(fake));

		expect(fetched.isOk()).toBe(true);
		expect(urls).toHaveLength(1);
		expect(await Bun.file(cached).bytes()).toEqual(BODY);
	});

	test("drops the other cached versions once a new download is verified", async () => {
		const { fake } = serving(BODY);
		const stale = cachedAt(STALE_SHA);
		await Bun.write(stale, WRONG);

		const fetched = await fetchBinary(root, deps(fake));

		expect(fetched.isOk()).toBe(true);
		expect(await Bun.file(stale).exists()).toBe(false);
		expect(await Bun.file(cachedAt(BODY_SHA)).exists()).toBe(true);
	});

	test("keeps the other cached versions when the download fails its hash", async () => {
		const { fake } = serving(WRONG);
		const stale = cachedAt(STALE_SHA);
		await Bun.write(stale, WRONG);

		await fetchBinary(root, deps(fake));

		expect(await Bun.file(stale).exists()).toBe(true);
	});

	test("never writes a download whose hash does not match", async () => {
		const { fake } = serving(WRONG);

		const fetched = await fetchBinary(root, deps(fake));

		expect(fetched.isErr() && fetched.error.kind).toBe("ShaMismatch");
		expect(fetched.isErr() && describeFetchError(fetched.error)).toContain(
			BODY_SHA
		);
		const cached = cachedAt(BODY_SHA);
		expect(await Bun.file(cached).exists()).toBe(false);
	});

	test("reports an HTTP error status", async () => {
		const { fake } = serving(BODY, 404);

		const fetched = await fetchBinary(root, deps(fake));

		expect(fetched.isErr() && fetched.error.kind).toBe("HttpStatus");
		expect(fetched.isErr() && describeFetchError(fetched.error)).toContain(
			"404"
		);
	});

	test("reports a network failure", async () => {
		const { fake } = offline();

		const fetched = await fetchBinary(root, deps(fake));

		expect(fetched.isErr() && fetched.error.kind).toBe("Network");
	});

	test("caches a Windows binary as tsrs-lint.exe", async () => {
		const { fake, urls } = serving(BODY);

		const fetched = await fetchBinary(root, {
			...deps(fake),
			platform: "win32",
		});

		const expected = join(
			root,
			".cache",
			"tsrs-lint",
			BODY_SHA,
			"tsrs-lint.exe"
		);
		expect(fetched.isOk() && fetched.value).toBe(expected);
		expect(urls).toEqual([`${URL_PREFIX}tsrs-lint-windows-amd64.exe`]);
		expect(await Bun.file(expected).bytes()).toEqual(BODY);
	});

	test("refuses an unsupported platform before any request", async () => {
		const { fake, urls } = serving(BODY);

		const fetched = await fetchBinary(root, {
			...deps(fake),
			platform: "freebsd",
		});

		expect(fetched.isErr() && fetched.error.kind).toBe(
			"UnsupportedPlatform"
		);
		expect(urls).toEqual([]);
	});
});
