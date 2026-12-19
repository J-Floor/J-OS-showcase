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
	type Tool,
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
	typescript: "7.0.2",
	tools: {
		"tsrs-lint": {
			"linux-x64": { asset: "tsrs-lint-linux-amd64", sha256: BODY_SHA },
			"darwin-arm64": {
				asset: "tsrs-lint-darwin-arm64",
				sha256: BODY_SHA,
			},
			"win32-x64": {
				asset: "tsrs-lint-windows-amd64.exe",
				sha256: BODY_SHA,
			},
		},
		tsrs: {
			"linux-x64": { asset: "tsrs-linux-amd64", sha256: BODY_SHA },
		},
	},
};
/** Node's platform-arch keys and the release's asset suffixes. */
const PLATFORMS: [string, string, string][] = [
	["linux", "x64", "linux-amd64"],
	["linux", "arm64", "linux-arm64"],
	["darwin", "arm64", "darwin-arm64"],
	["darwin", "x64", "darwin-amd64"],
	["win32", "x64", "windows-amd64.exe"],
	["win32", "arm64", "windows-arm64.exe"],
];
const SHA256 = /^[0-9a-f]{64}$/u;

let root = "";

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "tsrs-lint-fetch-test-"));
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

/** Where the binary for `sha` is cached under the test's root. */
function cachedAt(sha: string, tool: Tool = "tsrs-lint"): string {
	return join(root, ".cache", tool, sha, tool);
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
		const target = resolveTarget("tsrs-lint", "linux", "x64", PIN);

		expect(target.isOk() && target.value).toEqual({
			asset: "tsrs-lint-linux-amd64",
			sha: BODY_SHA,
		});
	});

	test.each(
		(["tsrs", "tsrs-lint"] as Tool[]).flatMap((tool) =>
			PLATFORMS.map(
				([platform, arch, suffix]) =>
					[tool, platform, arch, `${tool}-${suffix}`] as const
			)
		)
	)(
		"pins %s for %s %s as %s in the real pin",
		(tool, platform, arch, asset) => {
			const target = resolveTarget(tool, platform, arch, pinFile);

			expect(target.isOk() && target.value.asset).toBe(asset);
			expect(target.isOk() && SHA256.test(target.value.sha)).toBe(true);
		}
	);

	test("refuses a platform with no pinned binary", () => {
		const target = resolveTarget("tsrs-lint", "freebsd", "x64", PIN);

		expect(target.isErr() && target.error.kind).toBe("UnsupportedPlatform");
		expect(target.isErr() && describeFetchError(target.error)).toBe(
			"no pinned tsrs-lint binary for freebsd-x64"
		);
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
	test("fetches the compiler into its own cache folder", async () => {
		const { fake, urls } = serving(BODY);

		const fetched = await fetchBinary(root, "tsrs", deps(fake));

		expect(fetched.isOk() && fetched.value).toBe(
			cachedAt(BODY_SHA, "tsrs")
		);
		expect(urls).toEqual([`${URL_PREFIX}tsrs-linux-amd64`]);
	});

	test("a new compiler download keeps the cached lint binary", async () => {
		const { fake } = serving(BODY);
		const lint = cachedAt(STALE_SHA);
		await Bun.write(lint, WRONG);

		await fetchBinary(root, "tsrs", deps(fake));

		expect(await Bun.file(lint).exists()).toBe(true);
	});

	test("downloads, verifies and caches the binary as executable", async () => {
		const { fake, urls } = serving(BODY);

		const fetched = await fetchBinary(root, "tsrs-lint", deps(fake));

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

		const fetched = await fetchBinary(root, "tsrs-lint", deps(fake));

		expect(fetched.isOk() && fetched.value).toBe(cached);
		expect(urls).toEqual([]);
	});

	test("replaces a corrupt cached binary with the verified download", async () => {
		const { fake, urls } = serving(BODY);
		const cached = cachedAt(BODY_SHA);
		await Bun.write(cached, WRONG);

		const fetched = await fetchBinary(root, "tsrs-lint", deps(fake));

		expect(fetched.isOk()).toBe(true);
		expect(urls).toHaveLength(1);
		expect(await Bun.file(cached).bytes()).toEqual(BODY);
	});

	test("drops the other cached versions once a new download is verified", async () => {
		const { fake } = serving(BODY);
		const stale = cachedAt(STALE_SHA);
		await Bun.write(stale, WRONG);

		const fetched = await fetchBinary(root, "tsrs-lint", deps(fake));

		expect(fetched.isOk()).toBe(true);
		expect(await Bun.file(stale).exists()).toBe(false);
		expect(await Bun.file(cachedAt(BODY_SHA)).exists()).toBe(true);
	});

	test("keeps the other cached versions when the download fails its hash", async () => {
		const { fake } = serving(WRONG);
		const stale = cachedAt(STALE_SHA);
		await Bun.write(stale, WRONG);

		await fetchBinary(root, "tsrs-lint", deps(fake));

		expect(await Bun.file(stale).exists()).toBe(true);
	});

	test("never writes a download whose hash does not match", async () => {
		const { fake } = serving(WRONG);

		const fetched = await fetchBinary(root, "tsrs-lint", deps(fake));

		expect(fetched.isErr() && fetched.error.kind).toBe("ShaMismatch");
		expect(fetched.isErr() && describeFetchError(fetched.error)).toContain(
			BODY_SHA
		);
		const cached = cachedAt(BODY_SHA);
		expect(await Bun.file(cached).exists()).toBe(false);
	});

	test("reports an HTTP error status", async () => {
		const { fake } = serving(BODY, 404);

		const fetched = await fetchBinary(root, "tsrs-lint", deps(fake));

		expect(fetched.isErr() && fetched.error.kind).toBe("HttpStatus");
		expect(fetched.isErr() && describeFetchError(fetched.error)).toContain(
			"404"
		);
	});

	test("reports a network failure", async () => {
		const { fake } = offline();

		const fetched = await fetchBinary(root, "tsrs-lint", deps(fake));

		expect(fetched.isErr() && fetched.error.kind).toBe("Network");
	});

	test("caches a Windows binary as tsrs-lint.exe", async () => {
		const { fake, urls } = serving(BODY);

		const fetched = await fetchBinary(root, "tsrs-lint", {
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

		const fetched = await fetchBinary(root, "tsrs-lint", {
			...deps(fake),
			platform: "freebsd",
		});

		expect(fetched.isErr() && fetched.error.kind).toBe(
			"UnsupportedPlatform"
		);
		expect(urls).toEqual([]);
	});
});
