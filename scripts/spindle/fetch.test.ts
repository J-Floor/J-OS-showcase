import { afterEach, describe, expect, test } from "bun:test";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import {
	cachedSpindleBinaryPath,
	cachedSpindlePluginsDirectory,
	describeSpindleFetchError,
	ensureSpindleBinary,
	ensureSpindlePlugins,
	resolveSpindlePlatform,
	resolveSpindlePlugins,
	sha256Hex,
	type SpindlePin,
} from "./fetch.ts";
import {
	cachedSpindleCurrentLinkPath,
	hasVerifiedSpindlePlugins,
	locateInstalledSpindle,
	SPINDLE_PLUGINS_MARKER,
} from "./locate.ts";
import {
	hasSpindleHookSession,
	recordSpindleHookSession,
} from "./sessionMarker.ts";

const temporaryRoots: string[] = [];

function makeTemporaryRoot(): string {
	const root = mkdtempSync(path.join(tmpdir(), "jos-spindle-fetch-"));
	temporaryRoots.push(root);
	return root;
}

function makeTarGz(files: Record<string, string>): Uint8Array {
	const work = makeTemporaryRoot();
	const source = path.join(work, "src");
	mkdirSync(source, { recursive: true });
	for (const [relativePath, content] of Object.entries(files)) {
		const target = path.join(source, relativePath);
		mkdirSync(path.dirname(target), { recursive: true });
		writeFileSync(target, content);
	}
	const archive = path.join(work, "bundle.tar.gz");
	const packed = Bun.spawnSync(["tar", "-czf", archive, "-C", source, "."]);
	if (packed.exitCode !== 0) {
		throw new Error(`tar failed: ${packed.stderr.toString()}`);
	}
	return new Uint8Array(readFileSync(archive));
}

function makePin(
	overrides: Partial<SpindlePin> & {
		binarySha?: string;
		pluginsSha?: string;
	} = {}
): SpindlePin {
	const binarySha = overrides.binarySha ?? "a".repeat(64);
	const pluginsSha = overrides.pluginsSha ?? "b".repeat(64);
	return {
		repo: overrides.repo ?? "stanlrt/spindle",
		tag: overrides.tag ?? "v0.1.0",
		platforms: overrides.platforms ?? {
			"linux-x64": {
				asset: "spindle-linux-amd64",
				sha256: binarySha,
			},
		},
		plugins: overrides.plugins ?? {
			asset: "spindle-plugins.tar.gz",
			sha256: pluginsSha,
		},
	};
}

afterEach(() => {
	while (temporaryRoots.length > 0) {
		const directory = temporaryRoots.pop();
		if (directory !== undefined) {
			rmSync(directory, { recursive: true, force: true });
		}
	}
});

describe("spindle binary pin resolution", () => {
	test("fails closed on unsupported platform or malformed digest", () => {
		const pin = makePin({
			platforms: {
				"linux-x64": {
					asset: "spindle-linux-amd64",
					sha256: "not-a-digest",
				},
			},
			plugins: {
				asset: "spindle-plugins.tar.gz",
				sha256: "also-bad",
			},
		});

		const missing = resolveSpindlePlatform("freebsd", "x64", pin);
		expect(missing.isErr()).toBe(true);
		if (missing.isErr()) {
			expect(describeSpindleFetchError(missing.error)).toContain(
				"freebsd-x64"
			);
		}

		const badBinary = resolveSpindlePlatform("linux", "x64", pin);
		expect(badBinary.isErr()).toBe(true);
		if (badBinary.isErr()) {
			expect(badBinary.error.kind).toBe("InvalidDigest");
		}

		const badPlugins = resolveSpindlePlugins(pin);
		expect(badPlugins.isErr()).toBe(true);
		if (badPlugins.isErr()) {
			expect(badPlugins.error.kind).toBe("InvalidDigest");
		}
	});

	test("downloads, verifies digest, caches, and reuses cached binary without re-fetching", async () => {
		const root = makeTemporaryRoot();
		const payload = new TextEncoder().encode("#!/bin/sh\necho ok\n");
		const digest = sha256Hex(payload);
		const pin = makePin({ binarySha: digest });

		let fetchCount = 0;
		const statuses: string[] = [];
		function stubFetch(): Promise<Response> {
			fetchCount += 1;
			return Promise.resolve(new Response(payload, { status: 200 }));
		}

		const first = await ensureSpindleBinary(root, {
			fetch: stubFetch,
			platform: "linux",
			arch: "x64",
			pin,
			onStatus: (message) => {
				statuses.push(message);
			},
		});
		expect(first.isOk()).toBe(true);
		expect(fetchCount).toBe(1);
		expect(statuses).toHaveLength(1);
		if (first.isOk()) {
			expect(readFileSync(first.value, "utf8")).toBe(
				"#!/bin/sh\necho ok\n"
			);
		}

		const second = await ensureSpindleBinary(root, {
			fetch: stubFetch,
			platform: "linux",
			arch: "x64",
			pin,
			onStatus: (message) => {
				statuses.push(message);
			},
		});
		expect(second.isOk()).toBe(true);
		expect(fetchCount).toBe(1);
		expect(statuses).toHaveLength(1);

		const currentLink = cachedSpindleCurrentLinkPath(root, "linux");
		expect(readlinkSync(currentLink)).toBe(path.join(digest, "spindle"));
		expect(existsSync(path.join(root, "node_modules", ".bin"))).toBe(false);

		// When node_modules/.bin exists, a cache hit also links node_modules/.bin/spindle.
		const binDirectory = path.join(root, "node_modules", ".bin");
		mkdirSync(binDirectory, { recursive: true });
		const third = await ensureSpindleBinary(root, {
			fetch: stubFetch,
			platform: "linux",
			arch: "x64",
			pin,
		});
		expect(third.isOk()).toBe(true);
		expect(fetchCount).toBe(1);
		const binLink = path.join(binDirectory, "spindle");
		expect(readlinkSync(binLink)).toBe(
			path.relative(
				binDirectory,
				cachedSpindleBinaryPath(root, digest, "linux")
			)
		);
	});

	test("fails closed on digest mismatch and refuses tampered cached bytes", async () => {
		const root = makeTemporaryRoot();
		const expectedPayload = new TextEncoder().encode("good-spindle-binary");
		const digest = sha256Hex(expectedPayload);
		const pin = makePin({ binarySha: digest });

		const cachePath = cachedSpindleBinaryPath(root, digest, "linux");
		mkdirSync(path.dirname(cachePath), { recursive: true });
		writeFileSync(cachePath, "tampered-bytes");

		const badDownload = await ensureSpindleBinary(root, {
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
		const payload = new TextEncoder().encode("fresh-win-spindle");
		const digest = sha256Hex(payload);
		const staleDirectory = path.join(root, ".cache", "spindle", "old-sha");
		mkdirSync(staleDirectory, { recursive: true });
		writeFileSync(path.join(staleDirectory, "spindle.exe"), "stale");
		const concurrentStagingLink = path.join(
			root,
			".cache",
			"spindle",
			"current.exe.in-flight.tmp"
		);
		writeFileSync(concurrentStagingLink, "in-flight");
		recordSpindleHookSession(root, "claude", "active-session-survives");

		const pin = makePin({
			platforms: {
				"win32-x64": {
					asset: "spindle-windows-amd64.exe",
					sha256: digest,
				},
			},
		});

		const httpFailure = await ensureSpindleBinary(root, {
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

		const installed = await ensureSpindleBinary(root, {
			fetch: () =>
				Promise.resolve(new Response(payload, { status: 200 })),
			platform: "win32",
			arch: "x64",
			pin,
		});
		expect(installed.isOk()).toBe(true);
		if (installed.isOk()) {
			expect(installed.value.endsWith("spindle.exe")).toBe(true);
		}
		expect(existsSync(staleDirectory)).toBe(false);
		expect(existsSync(concurrentStagingLink)).toBe(true);
		expect(
			hasSpindleHookSession(root, "claude", "active-session-survives")
		).toBe(true);
	});
});

describe("spindle plugins bundle fetch", () => {
	test("downloads, verifies, extracts, records .sha256 marker, and reuses cache", async () => {
		const root = makeTemporaryRoot();
		const archive = makeTarGz({
			"ci-design/plugin.toml": 'name = "ci-design"\n',
			"ux/plugin.toml": 'name = "ux"\n',
			"frontend/plugin.toml": 'name = "frontend"\n',
		});
		const digest = sha256Hex(archive);
		const pin = makePin({ pluginsSha: digest });

		let fetchCount = 0;
		function stubFetch(): Promise<Response> {
			fetchCount += 1;
			return Promise.resolve(new Response(archive, { status: 200 }));
		}

		const first = await ensureSpindlePlugins(root, {
			fetch: stubFetch,
			pin,
		});
		expect(first.isOk()).toBe(true);
		expect(fetchCount).toBe(1);
		const pluginsDirectory = cachedSpindlePluginsDirectory(root);
		expect(
			readFileSync(
				path.join(pluginsDirectory, "ci-design/plugin.toml"),
				"utf8"
			)
		).toContain("ci-design");
		expect(
			readFileSync(
				path.join(pluginsDirectory, SPINDLE_PLUGINS_MARKER),
				"utf8"
			)
		).toBe(`${digest}\n`);
		expect(hasVerifiedSpindlePlugins(root, digest)).toBe(true);

		const second = await ensureSpindlePlugins(root, {
			fetch: stubFetch,
			pin,
		});
		expect(second.isOk()).toBe(true);
		expect(fetchCount).toBe(1);
	});

	test("replaces stale extracted plugins atomically when pinned digest changes", async () => {
		const root = makeTemporaryRoot();
		const pluginsDirectory = cachedSpindlePluginsDirectory(root);
		mkdirSync(path.join(pluginsDirectory, "old-plugin"), {
			recursive: true,
		});
		writeFileSync(
			path.join(pluginsDirectory, "old-plugin/stale.txt"),
			"old"
		);
		writeFileSync(
			path.join(pluginsDirectory, SPINDLE_PLUGINS_MARKER),
			`${"1".repeat(64)}\n`
		);

		const archive = makeTarGz({
			"ux/plugin.toml": 'name = "ux"\n',
		});
		const digest = sha256Hex(archive);
		const pin = makePin({ pluginsSha: digest });

		const updated = await ensureSpindlePlugins(root, {
			fetch: () =>
				Promise.resolve(new Response(archive, { status: 200 })),
			pin,
		});
		expect(updated.isOk()).toBe(true);
		expect(existsSync(path.join(pluginsDirectory, "old-plugin"))).toBe(
			false
		);
		expect(existsSync(path.join(pluginsDirectory, "ux/plugin.toml"))).toBe(
			true
		);
	});

	test("fails closed on digest mismatch or corrupt archive without clobbering existing plugins", async () => {
		const root = makeTemporaryRoot();
		const pluginsDirectory = cachedSpindlePluginsDirectory(root);
		mkdirSync(path.join(pluginsDirectory, "existing"), { recursive: true });
		writeFileSync(path.join(pluginsDirectory, "existing/keep.txt"), "keep");

		const badBytes = new TextEncoder().encode("not a tar archive");
		const badDigestPin = makePin({ pluginsSha: "c".repeat(64) });
		const mismatch = await ensureSpindlePlugins(root, {
			fetch: () =>
				Promise.resolve(new Response(badBytes, { status: 200 })),
			pin: badDigestPin,
		});
		expect(mismatch.isErr()).toBe(true);
		if (mismatch.isErr()) {
			expect(mismatch.error.kind).toBe("DigestMismatch");
		}

		const corruptPin = makePin({ pluginsSha: sha256Hex(badBytes) });
		const corrupt = await ensureSpindlePlugins(root, {
			fetch: () =>
				Promise.resolve(new Response(badBytes, { status: 200 })),
			pin: corruptPin,
		});
		expect(corrupt.isErr()).toBe(true);
		if (corrupt.isErr()) {
			expect(corrupt.error.kind).toBe("ExtractFailed");
		}
		expect(
			readFileSync(
				path.join(pluginsDirectory, "existing/keep.txt"),
				"utf8"
			)
		).toBe("keep");
		const leftovers = readdirSync(path.join(root, ".cache")).filter(
			(name) => name.includes(".spindle-plugins.")
		);
		expect(leftovers).toEqual([]);
	});

	test("handles 4 concurrent cold-cache installs with 100% success and zero leaked staging files", async () => {
		const root = makeTemporaryRoot();
		const archive = makeTarGz({
			"ci-design/plugin.toml": 'name = "ci-design"\n',
			"ux/plugin.toml": 'name = "ux"\n',
		});
		const digest = sha256Hex(archive);
		const pin = makePin({ pluginsSha: digest });

		const results = await Promise.all(
			[1, 2, 3, 4].map(() =>
				ensureSpindlePlugins(root, {
					fetch: () =>
						Promise.resolve(new Response(archive, { status: 200 })),
					pin,
				})
			)
		);

		for (const result of results) {
			expect(result.isOk()).toBe(true);
		}
		const pluginsDirectory = cachedSpindlePluginsDirectory(root);
		expect(
			readFileSync(
				path.join(pluginsDirectory, SPINDLE_PLUGINS_MARKER),
				"utf8"
			).trim()
		).toBe(digest);
		expect(
			readFileSync(
				path.join(pluginsDirectory, "ci-design/plugin.toml"),
				"utf8"
			)
		).toContain("ci-design");

		const cacheEntries = readdirSync(path.join(root, ".cache"));
		expect(cacheEntries).toEqual(["spindle-plugins"]);
	});
});

describe("locateInstalledSpindle", () => {
	test("prefers executable SPINDLE_BIN and rejects non-executable SPINDLE_BIN", () => {
		const root = makeTemporaryRoot();
		const binary = path.join(root, "fake-spindle");
		writeFileSync(binary, "#!/bin/sh\nexit 0\n");
		chmodSync(binary, 0o755);

		expect(
			locateInstalledSpindle(root, { env: { SPINDLE_BIN: binary } })
		).toEqual({
			ok: true,
			binary,
			source: "env",
		});

		const missing = locateInstalledSpindle(root, {
			env: { SPINDLE_BIN: path.join(root, "does-not-exist") },
		});
		expect(missing.ok).toBe(false);
	});

	test("accepts verified cached binary and rejects missing or tampered cache", () => {
		const root = makeTemporaryRoot();
		const payload = new TextEncoder().encode("#!/bin/sh\nexit 0\n");
		const digest = sha256Hex(payload);
		const pin = makePin({ binarySha: digest });

		const missing = locateInstalledSpindle(root, {
			env: {},
			platform: "linux",
			arch: "x64",
			pin,
		});
		expect(missing.ok).toBe(false);

		const cachePath = cachedSpindleBinaryPath(root, digest, "linux");
		mkdirSync(path.dirname(cachePath), { recursive: true });
		writeFileSync(cachePath, payload);
		chmodSync(cachePath, 0o755);

		expect(
			locateInstalledSpindle(root, {
				env: {},
				platform: "linux",
				arch: "x64",
				pin,
			})
		).toEqual({
			ok: true,
			binary: cachePath,
			source: "cache",
		});

		writeFileSync(cachePath, "tampered");
		const tampered = locateInstalledSpindle(root, {
			env: {},
			platform: "linux",
			arch: "x64",
			pin,
		});
		expect(tampered.ok).toBe(false);
	});
});
