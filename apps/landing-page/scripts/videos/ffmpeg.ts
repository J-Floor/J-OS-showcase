import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { access, mkdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

import { downloadAsset, type FetchFunction } from "@j-os/native/download";
import { err, errAsync, ok, okAsync, ResultAsync } from "neverthrow";

import pinned from "./ffmpeg.json";

export const run = promisify(execFile);

type FfmpegPin = {
	repo: string;
	tag: string;
	platforms: Partial<Record<string, { asset: string; sha256: string }>>;
};

export type FfmpegHost = {
	/** Where the program is kept between builds. */
	cache: string;
	/** `<platform>-<arch>`, as Node names them. */
	platform: string;
	pin: FfmpegPin;
	fetch: FetchFunction;
};

/** Changes with the version of ffmpeg, so a new version encodes again. */
export const ffmpegVersion = pinned.tag;

export function thisHost(cache: string): FfmpegHost {
	return {
		cache,
		platform: `${process.platform}-${process.arch}`,
		pin: pinned,
		fetch,
	};
}

/** Unpacks next to `folder` first, so a stopped build leaves no half program there. */
async function unpack(bytes: Uint8Array, folder: string) {
	const partial = `${folder}.${randomUUID()}`;
	await mkdir(partial, { recursive: true });
	const archive = path.join(partial, "ffmpeg.tar.xz");
	await writeFile(archive, bytes);
	await run("tar", ["-xJf", archive, "-C", partial, "ffmpeg"]);
	await rm(archive);
	await rm(folder, { recursive: true, force: true });
	await rename(partial, folder);
}

/** The path of the pinned ffmpeg, downloaded and checked the first time. */
export function ffmpegFor({
	cache,
	platform,
	pin,
	fetch: download,
}: FfmpegHost): ResultAsync<string, string> {
	const build = pin.platforms[platform];
	if (build === undefined)
		return errAsync(`there is no pinned ffmpeg for ${platform}`);
	const folder = path.join(cache, build.sha256);
	const program = path.join(folder, "ffmpeg");
	return ResultAsync.fromPromise(access(program), String)
		.orElse(() =>
			downloadAsset(
				{ repo: pin.repo, tag: pin.tag, asset: build.asset },
				download
			)
				.andThen((bytes) => {
					const actual = createHash("sha256")
						.update(bytes)
						.digest("hex");
					return actual === build.sha256
						? ok(bytes)
						: err(
								`${build.asset} hashes to ${actual}, not to the pinned ${build.sha256}`
							);
				})
				.andThen((bytes) =>
					ResultAsync.fromPromise(
						unpack(bytes, folder),
						(cause) =>
							`could not unpack ${build.asset}: ${String(cause)}`
					)
				)
		)
		.andThen(() => okAsync(program));
}
