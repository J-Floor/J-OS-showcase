import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { installArchive } from "./install.ts";

import {
	checkedReleaseEntry,
	directoryDigest,
	type NativeContext,
	releaseDirectory,
	sha256Hex,
} from "./index.js";

let work: string;

beforeEach(() => {
	work = mkdtempSync(join(tmpdir(), "jos-native-install-"));
});

afterEach(() => {
	rmSync(work, { recursive: true, force: true });
});

/** A tar.gz of one distribution directory, and pins matching it. */
function archiveFixture(): { archive: Uint8Array; context: NativeContext } {
	const staged = join(work, "stage", "fake-dist");
	mkdirSync(staged, { recursive: true });
	writeFileSync(join(staged, "index.js"), "module.exports = {};\n");
	writeFileSync(join(staged, "addon.node"), "binary");
	const archivePath = join(work, "fake.tar.gz");
	// oxlint-disable-next-line no-os-command-from-path -- the system tar, as native:fetch uses
	spawnSync("tar", [
		"-czf",
		archivePath,
		"-C",
		join(work, "stage"),
		"fake-dist",
	]);
	const archive = new Uint8Array(readFileSync(archivePath));
	const context: NativeContext = {
		pins: {
			released: {
				fake: {
					repo: "example/fake",
					tag: "jos-v1",
					rev: "0".repeat(40),
					build: "scripts/build-dist.sh",
					entry: "index.js",
					platforms: {
						"test-os": {
							asset: "fake.tar.gz",
							sha256: sha256Hex(archive),
							binary: "addon.node",
							binarySha256: sha256Hex(
								new TextEncoder().encode("binary")
							),
							treeSha256: directoryDigest(staged),
						},
					},
				},
			},
			source: {},
		},
		repositoryRoot: work,
		cacheRoot: join(work, "cache"),
		platform: "test-os",
	};
	return { archive, context };
}

function installedDirectory(context: NativeContext): string {
	const platform = context.pins.released.fake?.platforms["test-os"];
	if (platform === undefined) return "";
	return releaseDirectory("fake", platform, context);
}

describe("installArchive", () => {
	it("installs a pinned archive where the loader finds it, once", () => {
		const { archive, context } = archiveFixture();
		expect(installArchive("fake", archive, context)._unsafeUnwrap()).toBe(
			"installed"
		);
		expect(checkedReleaseEntry("fake", context).isOk()).toBe(true);
		expect(installArchive("fake", archive, context)._unsafeUnwrap()).toBe(
			"already installed"
		);
	});

	it("installs nothing from an archive that does not hash to the pin", () => {
		const { archive, context } = archiveFixture();
		const tampered = new Uint8Array([...archive, 0]);
		expect(
			installArchive("fake", tampered, context)._unsafeUnwrapErr()
		).toMatch(/the archive hashes to [0-9a-f]{64}, but pin\.json pins/);
		expect(existsSync(installedDirectory(context))).toBe(false);
	});

	it("installs nothing when the binary inside does not match", () => {
		const { archive, context } = archiveFixture();
		const platform = context.pins.released.fake?.platforms["test-os"];
		if (platform !== undefined) platform.binarySha256 = "0".repeat(64);
		expect(
			installArchive("fake", archive, context)._unsafeUnwrapErr()
		).toMatch(
			/addon\.node hashes to [0-9a-f]{64}, but pin\.json pins 0{64}/
		);
		expect(existsSync(installedDirectory(context))).toBe(false);
	});

	it("installs nothing when the files inside do not match", () => {
		const { archive, context } = archiveFixture();
		const platform = context.pins.released.fake?.platforms["test-os"];
		if (platform !== undefined) platform.treeSha256 = "0".repeat(64);
		expect(
			installArchive("fake", archive, context)._unsafeUnwrapErr()
		).toMatch(
			/the extracted files hash to [0-9a-f]{64}, but pin\.json pins 0{64}/
		);
		expect(existsSync(installedDirectory(context))).toBe(false);
	});

	it("fails on a platform with no pin, naming the local build", () => {
		const { archive, context } = archiveFixture();
		expect(
			installArchive("fake", archive, {
				...context,
				platform: "darwin-arm64",
			})._unsafeUnwrapErr()
		).toMatch(
			/has no pinned build for darwin-arm64 .*scripts\/build-dist\.sh darwin-arm64/
		);
	});
});
