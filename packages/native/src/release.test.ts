import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import {
	chmodSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
	assetName,
	PLATFORMS,
	pinReleases,
	planLines,
	planRelease,
	SHOWCASE_REPO,
	smokeBinaries,
	stageBuilds,
} from "./release.js";

import {
	DEFAULT_CONTEXT,
	type NativeContext,
	noReleaseMessage,
	type Pins,
	type SourcePin,
	sha256Hex,
	sourceBuildPath,
	sourceDigest,
} from "./index.js";

const SHARED_SOURCES = ["Cargo.toml", "Cargo.lock", "rust-toolchain.toml"];

const SOURCE_PINS: Record<string, SourcePin> = {
	"vite-hooks": {
		crate: "jos-vite-hooks",
		kind: "addon",
		sources: [...SHARED_SOURCES, "crates/jos-vite-hooks"],
	},
	"jos-quality": {
		crate: "jos-quality",
		kind: "binary",
		sources: [...SHARED_SOURCES, "crates/jos-quality"],
	},
	"jos-coverage": {
		crate: "jos-coverage",
		kind: "binary",
		sources: [...SHARED_SOURCES, "crates/jos-coverage"],
	},
};

const SOURCE_FILES: Record<string, string> = {
	"Cargo.toml": "[workspace]\n",
	"Cargo.lock": "# lock\n",
	"rust-toolchain.toml": '[toolchain]\nchannel = "1.0.0"\n',
	"crates/jos-vite-hooks/src/lib.rs": "pub fn hooks() {}\n",
	"crates/jos-quality/src/main.rs": "fn main() {}\n",
	"crates/jos-coverage/src/main.rs": "fn main() {}\n",
};

let work: string;

beforeEach(() => {
	work = mkdtempSync(join(tmpdir(), "jos-release-"));
});

afterEach(() => {
	rmSync(work, { recursive: true, force: true });
});

function git(args: string[]) {
	// oxlint-disable-next-line no-os-command-from-path -- the test repository uses the developer's own git, as index.js does
	spawnSync("git", args, { cwd: work });
}

function writeIn(root: string, files: Record<string, string>) {
	for (const [file, text] of Object.entries(files)) {
		mkdirSync(dirname(join(root, file)), { recursive: true });
		writeFileSync(join(root, file), text);
	}
}

/** A checkout with the three workspace tools and a pin.json without releases. */
function fixture(): NativeContext {
	writeIn(work, SOURCE_FILES);
	git(["init", "-q"]);
	git(["add", "-A"]);
	const pins: Pins = { released: {}, source: SOURCE_PINS };
	writeIn(work, {
		"packages/native/pin.json": `${JSON.stringify(pins, null, "\t")}\n`,
	});
	return {
		pins,
		repositoryRoot: work,
		cacheRoot: join(work, ".cache", "native"),
		platform: "linux-x64",
	};
}

/** Source digest of `tool` in the fixture checkout, which must be readable. */
function digestOf(context: NativeContext, tool: string): string {
	const digest = sourceDigest(tool, context);
	expect(digest.isOk()).toBe(true);
	return digest._unsafeUnwrap();
}

/** Pins where every tool has a release built from the fixture's current sources. */
function releasedPins(context: NativeContext): Pins {
	const source: Record<string, SourcePin> = {};
	for (const [tool, pin] of Object.entries(context.pins.source)) {
		source[tool] = {
			...pin,
			release: {
				repo: SHOWCASE_REPO,
				tag: "rust-tools-old",
				sourceDigest: digestOf(context, tool),
				platforms: {},
			},
		};
	}
	return { released: {}, source };
}

/** Writes one distinct file per tool and platform, named as the release names them. */
function stageAssets(context: NativeContext, directory: string): string {
	mkdirSync(directory, { recursive: true });
	for (const [tool, pin] of Object.entries(context.pins.source)) {
		for (const platform of PLATFORMS) {
			const name = assetName(tool, pin.kind, platform);
			writeFileSync(join(directory, name), `${tool} ${platform}\n`);
		}
	}
	return directory;
}

/** A fake built binary at the path the release checks, with its record. */
function fakeBinary(
	context: NativeContext,
	tool: string,
	script: string,
	isExecutable = true
) {
	const path = sourceBuildPath(tool, digestOf(context, tool), context);
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, `#!/bin/sh\n${script}\n`);
	chmodSync(path, isExecutable ? 0o755 : 0o644);
	writeFileSync(`${path}.sha256`, `${sha256Hex(readFileSync(path))}\n`);
}

describe("assetName", () => {
	it("names an addon .node and a binary bare", () => {
		expect(assetName("vite-hooks", "addon", "linux-x64")).toBe(
			"vite-hooks-linux-x64.node"
		);
		expect(assetName("jos-quality", "binary", "darwin-arm64")).toBe(
			"jos-quality-darwin-arm64"
		);
	});

	it("names a Windows binary .exe", () => {
		expect(assetName("jos-coverage", "binary", "win32-x64")).toBe(
			"jos-coverage-win32-x64.exe"
		);
	});
});

describe("planRelease", () => {
	it("is needed, with a tag over the three digests, when no tool has a release", () => {
		const context = fixture();
		const plan = planRelease(context)._unsafeUnwrap();
		expect(plan.isNeeded).toBe(true);
		expect(plan.tag).toMatch(/^rust-tools-[0-9a-f]{12}$/);
	});

	it("takes its tools from pin.json, in pin.json's order, so the tag does not change", () => {
		expect(Object.keys(DEFAULT_CONTEXT.pins.source)).toEqual([
			"vite-hooks",
			"jos-quality",
			"jos-coverage",
		]);
		expect(planRelease(DEFAULT_CONTEXT)._unsafeUnwrap().tag).toMatch(
			/^rust-tools-[0-9a-f]{12}$/
		);
	});

	it("is not needed when every release matches today's sources", () => {
		const base = fixture();
		const context = { ...base, pins: releasedPins(base) };
		expect(planRelease(context)._unsafeUnwrap().isNeeded).toBe(false);
	});

	it("is needed when one tool's release is for other sources", () => {
		const base = fixture();
		const pins = releasedPins(base);
		const quality = pins.source["jos-quality"];
		if (quality?.release === undefined) throw new Error("fixture");
		pins.source["jos-quality"] = {
			...quality,
			release: { ...quality.release, sourceDigest: "f".repeat(64) },
		};
		expect(planRelease({ ...base, pins })._unsafeUnwrap().isNeeded).toBe(
			true
		);
	});

	it("is needed when a tool has no release, though the others do", () => {
		const base = fixture();
		const pins = releasedPins(base);
		const coverage = pins.source["jos-coverage"];
		if (coverage === undefined) throw new Error("fixture");
		pins.source["jos-coverage"] = {
			crate: coverage.crate,
			kind: coverage.kind,
			sources: coverage.sources,
		};
		expect(planRelease({ ...base, pins })._unsafeUnwrap().isNeeded).toBe(
			true
		);
	});

	it("changes its tag when a source changes", () => {
		const context = fixture();
		const before = planRelease(context)._unsafeUnwrap();
		writeIn(work, {
			"crates/jos-coverage/src/main.rs": "fn main() {}\n// x\n",
		});
		git(["add", "-A"]);
		const after = planRelease(context)._unsafeUnwrap();
		expect(after.tag).not.toBe(before.tag);
	});
});

describe("planLines", () => {
	it("writes the two lines $GITHUB_OUTPUT reads, in this order", () => {
		const context = fixture();
		const plan = planRelease(context)._unsafeUnwrap();
		expect(planLines(context)._unsafeUnwrap()).toBe(
			`needed=true\ntag=${plan.tag}\n`
		);
	});
});

describe("pinReleases", () => {
	it("fails, naming the asset, when one tool × platform file is missing", () => {
		const context = fixture();
		const assets = stageAssets(context, join(work, "assets"));
		rmSync(join(assets, "jos-quality-win32-x64.exe"));
		const result = pinReleases({
			context,
			assetsDirectory: assets,
			tag: "rust-tools-abc",
		});
		expect(result._unsafeUnwrapErr()).toContain(
			"jos-quality-win32-x64.exe"
		);
	});

	it("leaves pin.json byte-identical when an asset is missing", () => {
		const context = fixture();
		const assets = stageAssets(context, join(work, "assets"));
		rmSync(join(assets, "jos-coverage-linux-x64"));
		const pinPath = join(work, "packages", "native", "pin.json");
		const before = readFileSync(pinPath, "utf8");
		pinReleases({
			context,
			assetsDirectory: assets,
			tag: "rust-tools-abc",
		});
		expect(readFileSync(pinPath, "utf8")).toBe(before);
	});

	it("writes a release block per tool with each file's SHA-256", () => {
		const context = fixture();
		const assets = stageAssets(context, join(work, "assets"));
		const pins = pinReleases({
			context,
			assetsDirectory: assets,
			tag: "rust-tools-abc",
		})._unsafeUnwrap();

		const vite = pins.source["vite-hooks"]?.release;
		expect(vite?.repo).toBe(SHOWCASE_REPO);
		expect(vite?.tag).toBe("rust-tools-abc");
		expect(vite?.sourceDigest).toBe(digestOf(context, "vite-hooks"));
		expect(vite?.platforms["linux-x64"]).toEqual({
			asset: "vite-hooks-linux-x64.node",
			sha256: sha256Hex(
				new TextEncoder().encode("vite-hooks linux-x64\n")
			),
		});
		expect(
			Object.keys(pins.source["jos-coverage"]?.release?.platforms ?? {})
		).toEqual([...PLATFORMS]);
	});

	it("writes pin.json in the present format and changes nothing on a second run", () => {
		const context = fixture();
		const assets = stageAssets(context, join(work, "assets"));
		const pinPath = join(work, "packages", "native", "pin.json");
		pinReleases({
			context,
			assetsDirectory: assets,
			tag: "rust-tools-abc",
		});
		const first = readFileSync(pinPath, "utf8");
		expect(first.endsWith("}\n")).toBe(true);
		expect(first).toContain('\t"source": {');

		pinReleases({
			context,
			assetsDirectory: assets,
			tag: "rust-tools-abc",
		});
		expect(readFileSync(pinPath, "utf8")).toBe(first);
	});

	it("leaves the plan not needed once the pins are written", () => {
		const context = fixture();
		const assets = stageAssets(context, join(work, "assets"));
		const pins = pinReleases({
			context,
			assetsDirectory: assets,
			tag: "rust-tools-abc",
		})._unsafeUnwrap();
		expect(planRelease({ ...context, pins })._unsafeUnwrap().isNeeded).toBe(
			false
		);
	});
});

describe("smokeBinaries", () => {
	it("accepts each binary that exits as its smoke run expects", () => {
		const context = fixture();
		fakeBinary(context, "jos-quality", "exit 0");
		fakeBinary(
			context,
			"jos-coverage",
			"echo 'jos-coverage: usage: jos-coverage expect' >&2\nexit 1"
		);
		expect(smokeBinaries(context).isOk()).toBe(true);
	});

	it("fails, naming the tool, when a binary exits otherwise", () => {
		const context = fixture();
		fakeBinary(context, "jos-quality", "exit 3");
		fakeBinary(
			context,
			"jos-coverage",
			"echo 'jos-coverage: usage: jos-coverage expect' >&2\nexit 1"
		);
		expect(smokeBinaries(context)._unsafeUnwrapErr()).toContain(
			"jos-quality exited 3, expected 0"
		);
	});

	it("fails, naming the text it lacks, when stderr does not contain it", () => {
		const context = fixture();
		fakeBinary(context, "jos-quality", "exit 0");
		fakeBinary(
			context,
			"jos-coverage",
			"echo 'something else' >&2\nexit 1"
		);
		expect(smokeBinaries(context)._unsafeUnwrapErr()).toBe(
			'jos-coverage stderr does not contain "usage: jos-coverage"'
		);
	});

	it("returns an error, not a throw, for a binary that cannot start", () => {
		const context = fixture();
		fakeBinary(context, "jos-quality", "exit 0", false);
		const failure = smokeBinaries(context)._unsafeUnwrapErr();
		expect(failure).toMatch(/^jos-quality could not start: /);
	});
});

describe("stageBuilds", () => {
	it("copies each tool's build under its asset name", () => {
		const context = fixture();
		fakeBinary(context, "vite-hooks", "exit 0");
		fakeBinary(context, "jos-quality", "exit 0");
		fakeBinary(context, "jos-coverage", "exit 0");
		const out = join(work, "dist");
		expect(stageBuilds(out, context)._unsafeUnwrap()).toEqual([
			"vite-hooks-linux-x64.node",
			"jos-quality-linux-x64",
			"jos-coverage-linux-x64",
		]);
		expect(readFileSync(join(out, "jos-quality-linux-x64"), "utf8")).toBe(
			readFileSync(
				sourceBuildPath(
					"jos-quality",
					digestOf(context, "jos-quality"),
					context
				),
				"utf8"
			)
		);
	});

	it("fails with the no-release message when a tool has no release", () => {
		const context = fixture();
		expect(
			stageBuilds(join(work, "dist"), context)._unsafeUnwrapErr()
		).toBe(noReleaseMessage("vite-hooks"));
	});
});
