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

import {
	checkedReleaseEntry,
	checkedSourceBinary,
	directoryDigest,
	type NativeContext,
	type Pins,
	releaseDirectory,
	sha256Hex,
	sourceBuildPath,
	sourceDigest,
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

/** A git checkout holding one crate, and pins naming it. */
function sourceFixture(): NativeContext {
	function git(...args: string[]): ReturnType<typeof spawnSync> {
		// oxlint-disable-next-line no-os-command-from-path -- the developer's own git, as every repo script uses
		return spawnSync("git", args, { cwd: work, encoding: "utf8" });
	}
	git("init", "-q");
	mkdirSync(join(work, "crate", "src"), { recursive: true });
	writeFileSync(join(work, "crate", "src", "lib.rs"), "pub fn f() {}\n");
	writeFileSync(join(work, ".gitignore"), "*.swp\ncache/\n");
	git("add", ".");
	return {
		pins: {
			released: {},
			source: { hooks: { crate: "hooks", sources: ["crate"] } },
		},
		repositoryRoot: work,
		cacheRoot: join(work, "cache"),
		platform: "test-os",
	};
}

function installBuild(context: NativeContext, bytes: Uint8Array): string {
	const binary = sourceBuildPath(
		"hooks",
		sourceDigest("hooks", context)._unsafeUnwrap(),
		context
	);
	mkdirSync(join(binary, ".."), { recursive: true });
	writeFileSync(binary, bytes);
	writeFileSync(`${binary}.sha256`, `${sha256Hex(bytes)}\n`);
	return binary;
}

describe("source addons", () => {
	it("loads the build of these sources when its bytes match the record", () => {
		const context = sourceFixture();
		const binary = installBuild(context, BINARY_BYTES);
		expect(checkedSourceBinary("hooks", context)._unsafeUnwrap()).toBe(
			binary
		);
	});

	it("is stale once a source changes", () => {
		const context = sourceFixture();
		installBuild(context, BINARY_BYTES);
		appendFileSync(join(work, "crate", "src", "lib.rs"), "// changed\n");
		expect(
			checkedSourceBinary("hooks", context)._unsafeUnwrapErr()
		).toMatch(
			/hooks is not built from these sources .*Run `bun run native:build hooks`/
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
		).toMatch(/hashes to [0-9a-f]{64}, but it was built as/);
	});

	it("treats a build without its recorded digest as missing, not as a crash", () => {
		const context = sourceFixture();
		const binary = installBuild(context, BINARY_BYTES);
		rmSync(`${binary}.sha256`);
		expect(
			checkedSourceBinary("hooks", context)._unsafeUnwrapErr()
		).toMatch(/not built from these sources/);
	});
});
