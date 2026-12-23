import { createHash, randomUUID } from "node:crypto";
import { access, mkdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";

import { err, okAsync, ResultAsync } from "neverthrow";

import { ffmpegFor, type FfmpegHost, ffmpegVersion, run } from "./ffmpeg.ts";

/**
 * The lines (height in pixels) of each size, and the `-crf` for each codec: a
 * lower one is a better picture and a larger file. A smaller original is never
 * enlarged.
 */
const SIZES = {
	phone: { lines: 720, crf: { av1: 43, h264: 27 } },
	wide: { lines: 1080, crf: { av1: 38, h264: 26 } },
};

const CODECS = {
	av1: ["-c:v", "libsvtav1", "-preset", "7", "-g", "300"],
	h264: ["-c:v", "libx264", "-preset", "medium"],
};

type Version = { size: keyof typeof SIZES; codec: keyof typeof CODECS };

export const versions: Version[] = [
	{ size: "phone", codec: "av1" },
	{ size: "phone", codec: "h264" },
	{ size: "wide", codec: "av1" },
	{ size: "wide", codec: "h264" },
];

/** What ffmpeg does to the original, without its file names: silent, no metadata, ready to stream. */
export function settingsOf({ size, codec }: Version) {
	const { lines, crf } = SIZES[size];
	return [
		"-an",
		"-map_metadata",
		"-1",
		"-vf",
		`scale=-2:min(${lines}\\,ih):flags=lanczos`,
		...CODECS[codec],
		"-crf",
		String(crf[codec]),
		"-pix_fmt",
		"yuv420p",
		"-movflags",
		"+faststart",
	];
}

/** Where a version is kept: the folder names the original's bytes, the settings and the ffmpeg version. */
function pathOf(
	cache: string,
	original: { file: string; bytes: Uint8Array },
	version: Version
) {
	const key = createHash("sha256")
		.update(original.bytes)
		.update(JSON.stringify([ffmpegVersion, settingsOf(version)]))
		.digest("hex");
	const name = path.parse(original.file).name;
	return path.join(
		cache,
		key,
		`${name}-${SIZES[version.size].lines}.${version.codec}.mp4`
	);
}

/** Encodes to a file next to `output` first, so a stopped build leaves no half video there. */
function encodeTo(
	output: string,
	job: { ffmpeg: string; file: string; version: Version }
): ResultAsync<void, unknown> {
	const partial = `${output}.${randomUUID()}.mp4`;
	async function encode() {
		await mkdir(path.dirname(output), { recursive: true });
		await run(job.ffmpeg, [
			"-nostdin",
			"-v",
			"error",
			"-i",
			job.file,
			...settingsOf(job.version),
			partial,
		]);
		await rename(partial, output);
	}
	return ResultAsync.fromPromise(encode(), (cause) => cause).orElse((cause) =>
		ResultAsync.fromPromise(
			rm(partial, { force: true }),
			(failure) => failure
		).andThen(() => err(cause))
	);
}

type EncodeHost = {
	/** Where the encoded videos are kept between builds. */
	cache: string;
	ffmpeg: FfmpegHost;
	report: (message: string) => void;
};

function encodeOne(
	original: { file: string; bytes: Uint8Array },
	version: Version,
	host: EncodeHost
): ResultAsync<string, string> {
	const output = pathOf(host.cache, original, version);
	return ResultAsync.fromPromise(access(output), String)
		.orElse(() =>
			ffmpegFor(host.ffmpeg).andThen((ffmpeg) => {
				host.report(`encoding ${path.basename(output)}`);
				return encodeTo(output, {
					ffmpeg,
					file: original.file,
					version,
				}).mapErr(
					(cause) =>
						`could not encode ${path.basename(output)}: ${String(cause)}`
				);
			})
		)
		.map(() => output);
}

/**
 * The path of every version of the video at `file`, in the order of
 * `versions`. Only a missing one is encoded, and one at a time: each encode
 * already uses every core.
 */
export function encodeVideo(
	file: string,
	host: EncodeHost
): ResultAsync<string[], string> {
	return ResultAsync.fromPromise(
		readFile(file),
		(cause) => `could not read ${file}: ${String(cause)}`
	).andThen((bytes) =>
		versions.reduce<ResultAsync<string[], string>>(
			(done, version) =>
				done.andThen((paths) =>
					encodeOne({ file, bytes }, version, host).map((output) => [
						...paths,
						output,
					])
				),
			okAsync([])
		)
	);
}
