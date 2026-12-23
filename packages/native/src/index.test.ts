import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import {
	appendFileSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { gitCheckout, recordLocalBuild, withRelease } from "./sourceFixture.ts";

import {
	checkedReleaseBinary,
	checkedReleaseEntry,
	checkedSourceBinary,
	directoryDigest,
	type NativeContext,
	noPlatformBuildMessage,
	noReleaseMessage,
	notInstalledMessage,
	type Pins,
	pinnedBuildPath,
	releaseDirectory,
	sha256Hex,
	sourceBuildPath,
	sourceDigest,
	sourcesChangedMessage,
} from "./index.js";

const BINARY = "addon.node";
const BINARY_BYTES = new TextEncoder().encode("not really a binary");
const ARCHIVE_SHA = "a".repeat(64);

let work: string;

beforeEach(() => {
	work = mkdtempSync(join(tmpdir(), "jos-native-"));
});

afterEach(() => {
	rmSync(work, { recursive: true, force: true });
});

/** A distribution directory (entry + binary) and pins that describe it. */
function releaseFixture(platform = "test-os"): {
	context: NativeContext;
	directory: string;
} {
	const staged = join(work, "staged");
	mkdirSync(staged, { recursive: true });
	writeFileSync(join(staged, "index.js"), "module.exports = {};\n");
	writeFileSync(join(staged, BINARY), BINARY_BYTES);
	const pins: Pins = {
		released: {
			fake: {
				repo: "example/fake",
				tag: "jos-v1",
				rev: "0".repeat(40),
				build: "scripts/build-dist.sh",
				entry: "index.js",
				platforms: {
					[platform]: {
						asset: "fake.tar.gz",
						sha256: ARCHIVE_SHA,
						binary: BINARY,
						binarySha256: sha256Hex(BINARY_BYTES),
						treeSha256: directoryDigest(staged),
					},
				},
			},
		},
		source: {},
	};
	const context: NativeContext = {
		pins,
		repositoryRoot: work,
		cacheRoot: join(work, "cache"),
		platform: "test-os",
	};
	const directory = releaseDirectory(
		"fake",
		{ sha256: ARCHIVE_SHA },
		context
	);
	mkdirSync(join(work, "cache", "fake"), { recursive: true });
	// oxlint-disable-next-line no-os-command-from-path -- the system cp, in a test fixture
	spawnSync("cp", ["-R", staged, directory]);
	return { context, directory };
}

describe("released addons", () => {
	it("returns the entry when the binary and every file match the pin", () => {
		const { context, directory } = releaseFixture();
		expect(checkedReleaseEntry("fake", context)._unsafeUnwrap()).toBe(
			join(directory, "index.js")
		);
	});

	it("returns the binary of a released program, checked the same way", () => {
		const { context, directory } = releaseFixture();
		expect(checkedReleaseBinary("fake", context)._unsafeUnwrap()).toBe(
			join(directory, BINARY)
		);
		appendFileSync(join(directory, BINARY), "x");
		expect(checkedReleaseBinary("fake", context).isErr()).toBe(true);
	});

	it("is not installed until native:fetch puts it in the cache", () => {
		const { context, directory } = releaseFixture();
		rmSync(directory, { recursive: true });
		expect(checkedReleaseEntry("fake", context)._unsafeUnwrapErr()).toMatch(
			/fake is not installed .*Run `bun run native:fetch`/
		);
	});

	it("refuses a binary that does not hash to the pin", () => {
		const { context, directory } = releaseFixture();
		appendFileSync(join(directory, BINARY), "x");
		expect(checkedReleaseEntry("fake", context)._unsafeUnwrapErr()).toMatch(
			/addon\.node hashes to [0-9a-f]{64}, but pin\.json pins/
		);
	});

	it("refuses a distribution with a file added beside the binary", () => {
		const { context, directory } = releaseFixture();
		writeFileSync(join(directory, "extra.js"), "");
		expect(checkedReleaseEntry("fake", context)._unsafeUnwrapErr()).toMatch(
			/the files in .* hash to [0-9a-f]{64}, but pin\.json pins/
		);
	});

	it("names how to build locally on a platform with no pin", () => {
		const { context } = releaseFixture("other-os");
		expect(checkedReleaseEntry("fake", context)._unsafeUnwrapErr()).toBe(
			"@j-os/native: fake has no pinned build for test-os (pinned: other-os). " +
				`Build it locally from example/fake at ${"0".repeat(40)} with \`scripts/build-dist.sh test-os\`, ` +
				"add that platform's digests to packages/native/pin.json, then run " +
				"`bun run native:fetch --archive fake=<archive>`."
		);
	});

	it("reads no environment variable", () => {
		const { context, directory } = releaseFixture();
		rmSync(directory, { recursive: true });
		process.env.SASSO_NATIVE_BINARY = join(work, "elsewhere.node");
		process.env.DOM_EXPRESSIONS_COMPILER_NATIVE = join(
			work,
			"elsewhere.node"
		);
		try {
			expect(checkedReleaseEntry("fake", context).isErr()).toBe(true);
		} finally {
			delete process.env.SASSO_NATIVE_BINARY;
			delete process.env.DOM_EXPRESSIONS_COMPILER_NATIVE;
		}
	});
});

/** A git checkout holding one crate, and pins naming it as an addon `hooks`. */
function sourceFixture(): NativeContext {
	gitCheckout(work, {
		"crate/src/lib.rs": "pub fn f() {}\n",
		".gitignore": "*.swp\ncache/\n",
	});
	return {
		pins: {
			released: {},
			source: {
				hooks: { crate: "hooks", kind: "addon", sources: ["crate"] },
			},
		},
		repositoryRoot: work,
		cacheRoot: join(work, "cache"),
		platform: "test-os",
	};
}

/** Writes a local build of `hooks` for `context`, with its record. */
function installBuild(context: NativeContext, bytes: Uint8Array): string {
	return recordLocalBuild(context, "hooks", bytes);
}

describe("source tools", () => {
	it("loads the build of these sources when its bytes match the record", () => {
		const context = sourceFixture();
		const binary = installBuild(context, BINARY_BYTES);
		expect(checkedSourceBinary("hooks", context)._unsafeUnwrap()).toBe(
			binary
		);
	});

	it("is stale once a source changes", () => {
		const base = sourceFixture();
		const digest = sourceDigest("hooks", base)._unsafeUnwrap();
		installBuild(base, BINARY_BYTES);
		const context: NativeContext = {
			...base,
			pins: {
				released: {},
				source: {
					hooks: {
						crate: "hooks",
						kind: "addon",
						sources: ["crate"],
						release: {
							repo: "example/hooks",
							tag: "rust-tools-1",
							sourceDigest: digest,
							platforms: {},
						},
					},
				},
			},
		};
		appendFileSync(join(work, "crate", "src", "lib.rs"), "// changed\n");
		expect(checkedSourceBinary("hooks", context)._unsafeUnwrapErr()).toBe(
			"hooks sources changed since pinned release; run 'bun run native:build hooks' (requires Rust), or push: CI builds and pins it."
		);
	});

	it("counts a new untracked source but no file git ignores", () => {
		const context = sourceFixture();
		const before = sourceDigest("hooks", context)._unsafeUnwrap();
		writeFileSync(join(work, "crate", "src", ".lib.rs.swp"), "editor");
		expect(sourceDigest("hooks", context)._unsafeUnwrap()).toBe(before);
		writeFileSync(join(work, "crate", "src", "new.rs"), "pub fn g() {}\n");
		expect(sourceDigest("hooks", context)._unsafeUnwrap()).not.toBe(before);
	});

	it("refuses a build whose bytes changed after it was recorded", () => {
		const context = sourceFixture();
		const binary = installBuild(context, BINARY_BYTES);
		appendFileSync(binary, "x");
		expect(
			checkedSourceBinary("hooks", context)._unsafeUnwrapErr()
		).toMatch(
			/hashes to [0-9a-f]{64}, but it was built as [0-9a-f]{64}; run 'bun run native:build hooks'$/
		);
	});

	it("accepts a local build through its record when no pinned file exists", () => {
		const context = withRelease(sourceFixture(), "hooks", {
			"test-os": { asset: "hooks-test-os.node", sha256: ARCHIVE_SHA },
		});
		const binary = installBuild(context, BINARY_BYTES);
		expect(checkedSourceBinary("hooks", context)._unsafeUnwrap()).toBe(
			binary
		);
	});

	it("names the rebuild command for a local build that does not match its record", () => {
		const context = sourceFixture();
		const binary = installBuild(context, BINARY_BYTES);
		writeFileSync(`${binary}.sha256`, `${ARCHIVE_SHA}\n`);
		expect(checkedSourceBinary("hooks", context)._unsafeUnwrapErr()).toBe(
			`${binary} hashes to ${sha256Hex(BINARY_BYTES)}, but it was built as ${ARCHIVE_SHA}; run 'bun run native:build hooks'`
		);
	});

	it("names the fetch command when the pinned file is not installed", () => {
		const context = withRelease(sourceFixture(), "hooks", {
			"test-os": { asset: "hooks-test-os.node", sha256: ARCHIVE_SHA },
		});
		expect(checkedSourceBinary("hooks", context)._unsafeUnwrapErr()).toBe(
			notInstalledMessage("hooks")
		);
	});

	it("names the rebuild when the sources differ from the pinned release", () => {
		const context = withRelease(
			sourceFixture(),
			"hooks",
			{ "test-os": { asset: "hooks-test-os.node", sha256: ARCHIVE_SHA } },
			"f".repeat(64)
		);
		expect(checkedSourceBinary("hooks", context)._unsafeUnwrapErr()).toBe(
			sourcesChangedMessage("hooks")
		);
	});

	it("names the rebuild when the platform has no pinned build", () => {
		const context = withRelease(sourceFixture(), "hooks", {});
		expect(checkedSourceBinary("hooks", context)._unsafeUnwrapErr()).toBe(
			noPlatformBuildMessage("hooks", "test-os")
		);
	});

	it("names the release gap when the tool has no pinned release yet", () => {
		expect(
			checkedSourceBinary("hooks", sourceFixture())._unsafeUnwrapErr()
		).toBe(noReleaseMessage("hooks"));
	});

	it("treats a build without its recorded digest as missing, not as a crash", () => {
		const context = sourceFixture();
		const binary = installBuild(context, BINARY_BYTES);
		rmSync(`${binary}.sha256`);
		expect(checkedSourceBinary("hooks", context)._unsafeUnwrapErr()).toBe(
			"hooks has no pinned release yet; run 'bun run native:build hooks' (requires Rust), or push: CI builds and pins it."
		);
	});
});

/** The pins of one addon and one binary, for this machine's `platform`. */
function buildPathContext(platform: string): NativeContext {
	return {
		pins: {
			released: {},
			source: {
				addon: { crate: "addon", kind: "addon", sources: ["crate"] },
				tool: { crate: "tool", kind: "binary", sources: ["crate"] },
			},
		},
		repositoryRoot: work,
		cacheRoot: join(work, "cache"),
		platform,
	};
}

describe("pinned build paths", () => {
	it("keeps a download apart from the local build, under a pinned/ directory", () => {
		const context = buildPathContext("linux-x64");
		expect(pinnedBuildPath("tool", "d", context)).toBe(
			join(work, "cache", "tool", "d", "pinned", "tool")
		);
		expect(pinnedBuildPath("addon", "d", context)).toBe(
			join(work, "cache", "addon", "d", "pinned", "addon.node")
		);
	});
});

describe("source build paths", () => {
	const context = buildPathContext;

	it("names an addon's build <name>.node", () => {
		expect(sourceBuildPath("addon", "d", context("linux-x64"))).toBe(
			join(work, "cache", "addon", "d", "addon.node")
		);
	});

	it("names a binary's build <name>", () => {
		expect(sourceBuildPath("tool", "d", context("linux-x64"))).toBe(
			join(work, "cache", "tool", "d", "tool")
		);
	});

	it("names a Windows binary's build <name>.exe", () => {
		expect(sourceBuildPath("tool", "d", context("win32-x64"))).toBe(
			join(work, "cache", "tool", "d", "tool.exe")
		);
	});
});
