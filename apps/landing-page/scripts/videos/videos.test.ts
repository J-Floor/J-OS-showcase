// @vitest-environment node
import { createHash } from "node:crypto";
import {
	access,
	chmod,
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rm,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { encodeVideo, settingsOf, versions } from "./encode.ts";
import { ffmpegFor, type FfmpegHost, run } from "./ffmpeg.ts";
import { moduleOf } from "./plugin.ts";

/** Stands in for ffmpeg: writes its arguments to the output, its last argument. */
const FAKE_FFMPEG = '#!/bin/sh\nfor last; do :; done\necho "$@" > "$last"\n';
/** Starts the output, then fails. */
const BROKEN_FFMPEG =
	'#!/bin/sh\nfor last; do :; done\necho half > "$last"\nexit 1\n';
const EXECUTABLE = 0o755;

let folder: string;
beforeEach(async () => {
	folder = await mkdtemp(path.join(tmpdir(), "videos-"));
});
afterEach(async () => {
	await rm(folder, { recursive: true, force: true });
});

async function writeProgram(file: string, script: string) {
	await mkdir(path.dirname(file), { recursive: true });
	await writeFile(file, script);
	await chmod(file, EXECUTABLE);
}

function hostWith(archive: Uint8Array<ArrayBuffer>, sha256?: string) {
	const fetch = vi.fn(() => Promise.resolve(new Response(archive)));
	const host: FfmpegHost = {
		cache: path.join(folder, "ffmpeg"),
		platform: "linux-x64",
		pin: {
			repo: "example/ffmpeg",
			tag: "v1",
			platforms: {
				"linux-x64": {
					asset: "ffmpeg.tar.xz",
					sha256:
						sha256 ??
						createHash("sha256").update(archive).digest("hex"),
				},
			},
		},
		fetch,
	};
	return { host, fetch };
}

async function archiveOf(script: string) {
	const source = path.join(folder, "source");
	await writeProgram(path.join(source, "ffmpeg"), script);
	const archive = path.join(folder, "archive.tar.xz");
	await run("tar", ["-cJf", archive, "-C", source, "ffmpeg"]);
	return new Uint8Array(await readFile(archive));
}

describe("the pinned ffmpeg", () => {
	it("is downloaded once, and runs", async () => {
		const { host, fetch } = hostWith(
			await archiveOf("#!/bin/sh\necho hi\n")
		);
		const first = await ffmpegFor(host);
		const second = await ffmpegFor(host);
		expect(second).toEqual(first);
		expect(fetch).toHaveBeenCalledOnce();
		const { stdout } = await run(first._unsafeUnwrap(), []);
		expect(stdout).toBe("hi\n");
	});

	it("is refused, and not kept, when it is not the pinned one", async () => {
		const pinned = "0".repeat(64);
		const { host } = hostWith(await archiveOf("#!/bin/sh\n"), pinned);
		const result = await ffmpegFor(host);
		expect(result._unsafeUnwrapErr()).toContain(
			`not to the pinned ${pinned}`
		);
		await expect(access(host.cache)).rejects.toThrow();
	});

	it("says so when this machine has none", async () => {
		const { host } = hostWith(new Uint8Array());
		const result = await ffmpegFor({ ...host, platform: "sunos-sparc" });
		expect(result._unsafeUnwrapErr()).toContain("sunos-sparc");
	});
});

async function setUp(script = FAKE_FFMPEG) {
	const { host: ffmpeg, fetch } = hostWith(new Uint8Array(), "ab");
	await writeProgram(path.join(ffmpeg.cache, "ab", "ffmpeg"), script);
	const file = path.join(folder, "clip.mp4");
	await writeFile(file, "original");
	const report = vi.fn();
	const cache = path.join(folder, "videos");
	return { file, report, fetch, host: { cache, ffmpeg, report } };
}

describe("the encoded videos", () => {
	it("are one file for each size and codec, silent and never enlarged", async () => {
		const { file, host } = await setUp();
		const result = await encodeVideo(file, host);
		const paths = result._unsafeUnwrap();
		expect(paths.map((output) => path.basename(output))).toEqual([
			"clip-720.av1.mp4",
			"clip-720.h264.mp4",
			"clip-1080.av1.mp4",
			"clip-1080.h264.mp4",
		]);
		const settings = await readFile(paths[0], "utf8");
		expect(settings).toContain("-an");
		expect(settings).toContain("min(720\\,ih)");
	});

	it("are kept, and made again only when the original changes", async () => {
		const { file, host, report } = await setUp();
		const first = await encodeVideo(file, host);
		expect(await encodeVideo(file, host)).toEqual(first);
		expect(report).toHaveBeenCalledTimes(versions.length);
		await writeFile(file, "a new original");
		expect(await encodeVideo(file, host)).not.toEqual(first);
		expect(report).toHaveBeenCalledTimes(2 * versions.length);
	});

	it("leave no half file behind when ffmpeg fails", async () => {
		const { file, host } = await setUp(BROKEN_FFMPEG);
		const result = await encodeVideo(file, host);
		expect(result._unsafeUnwrapErr()).toContain(
			"could not encode clip-720.av1.mp4"
		);
		const kept = await readdir(host.cache, { recursive: true });
		expect(kept.filter((name) => name.endsWith(".mp4"))).toEqual([]);
	});

	it("need their original", async () => {
		const { host } = await setUp();
		const result = await encodeVideo(path.join(folder, "gone.mp4"), host);
		expect(result._unsafeUnwrapErr()).toContain("could not read");
	});
});

it("gives the page the file of each size and codec", () => {
	const code = moduleOf(
		versions.map(({ size, codec }) => `/${size}-${codec}`)
	);
	versions.forEach(({ size, codec }, index) => {
		expect(code).toContain(
			`import v${index} from "/${size}-${codec}?url";`
		);
		expect(code).toContain(`files.${size}.${codec} = v${index};`);
	});
});

it("encodes each version with settings of its own", () => {
	const settings = versions.map((version) => settingsOf(version).join(" "));
	expect(new Set(settings).size).toBe(versions.length);
});
