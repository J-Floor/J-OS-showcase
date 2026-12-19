/**
 * The one download of a prebuilt file from a release: the URL of an asset,
 * the timeout, the HTTP status check and the body read. Every fetch of a
 * release asset (the released addons and the source tools) goes through
 * `downloadAsset`. The caller checks the bytes against pin.json.
 */
import { err, ok, type Result, ResultAsync } from "neverthrow";

import { DOWNLOAD_TIMEOUT_MS } from "./index.js";

/** The `fetch` the downloads use; tests pass a fake. */
export type FetchFunction = (
	url: string,
	init: { signal: AbortSignal }
) => Promise<Response>;

/** One asset of a release on GitHub. */
export type ReleaseAsset = { repo: string; tag: string; asset: string };

/** The URL of one release asset. */
export function releaseAssetUrl({ repo, tag, asset }: ReleaseAsset): string {
	return `https://github.com/${repo}/releases/download/${tag}/${asset}`;
}

/** The bytes of one release asset, or why they could not be had. Never rejects. */
export function downloadAsset(
	release: ReleaseAsset,
	fetch: FetchFunction
): ResultAsync<Uint8Array, string> {
	const url = releaseAssetUrl(release);
	return ResultAsync.fromPromise(
		fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) }),
		(cause) => `could not download ${url}: ${String(cause)}`
	)
		.andThen((response): Result<Response, string> =>
			response.ok
				? ok(response)
				: err(`download of ${url} failed with HTTP ${response.status}`)
		)
		.andThen((response) =>
			ResultAsync.fromPromise(
				response.arrayBuffer(),
				(cause) => `could not read ${url}: ${String(cause)}`
			)
		)
		.map((buffer) => new Uint8Array(buffer));
}
