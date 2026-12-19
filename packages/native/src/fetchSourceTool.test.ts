import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { fetchSourceTool } from "./fetchSourceTool.ts";
import {
	gitCheckout,
	type Platforms,
	recordLocalBuild,
	withRelease as withReleaseOf,
} from "./sourceFixture.ts";

import {
	checkedSourceBinary,
	type NativeContext,
	noPlatformBuildMessage,
	noReleaseMessage,
	pinnedBuildPath,
	sha256Hex,
	sourceBuildPath,
	sourceDigest,
	sourcesChangedMessage,
} from "./index.js";

const NAME = "tool";
const BYTES = new TextEncoder().encode("prebuilt tool bytes");
const OTHER_BYTES = new TextEncoder().encode("a different build");
const TAG = "rust-tools-1";
const ASSET = "tool-test-os";
const URL = `https://github.com/example/tools/releases/download/${TAG}/${ASSET}`;

let work: string;

beforeEach(() => {
	work = mkdtempSync(join(tmpdir(), "jos-workspace-"));
});

afterEach(() => {
	rmSync(work, { recursive: true, force: true });
});

/** A git checkout with one crate, and a context that pins it as a binary. */
function fixture(): NativeContext {
	gitCheckout(work, { "crate/main.rs": "fn main() {}\n" });
	return {
		pins: {
			released: {},
			source: {
				[NAME]: { crate: NAME, kind: "binary", sources: ["crate"] },
			},
		},
		repositoryRoot: work,
		cacheRoot: join(work, "cache"),
		platform: "test-os",
	};
}

/** Pins a release of tool NAME for the current sources, with `platforms` rows. */
function withRelease(
	context: NativeContext,
	platforms: Platforms = {
		"test-os": { asset: ASSET, sha256: sha256Hex(BYTES) },
	},
	digest?: string
): NativeContext {
	return withReleaseOf(context, NAME, platforms, digest);
}

/** A fake `fetch` that answers with `body` and `status`, or rejects with an Error. */
function fakeFetch(body: Uint8Array<ArrayBuffer> | Error, status = 200) {
	const urls: string[] = [];
	function fetch(url: string): Promise<Response> {
		urls.push(url);
		if (body instanceof Error) return Promise.reject(body);
		return Promise.resolve(new Response(body, { status }));
	}
	return { fetch, urls };
}

function digestOf(context: NativeContext): string {
	return sourceDigest(NAME, context)._unsafeUnwrap();
}

function pinnedPath(context: NativeContext): string {
	return pinnedBuildPath(NAME, digestOf(context), context);
}

function localPath(context: NativeContext): string {
	return sourceBuildPath(NAME, digestOf(context), context);
}

/** Leftover partial downloads beside the pinned file. */
function partialsIn(context: NativeContext): string[] {
	const directory = join(pinnedPath(context), "..");
	if (!existsSync(directory)) return [];
	return readdirSync(directory).filter((file) => file.endsWith(".part"));
}

describe("fetchSourceTool", () => {
	it("downloads a matching build to the pinned path, with no record, runnable", async () => {
		const context = withRelease(fixture());
		const { fetch, urls } = fakeFetch(BYTES);

		const result = await fetchSourceTool(NAME, { context, fetch });

		expect(result._unsafeUnwrap()).toBe("installed");
		expect(urls).toEqual([URL]);
		const pinned = pinnedPath(context);
		expect(readFileSync(pinned)).toEqual(Buffer.from(BYTES));
		expect(existsSync(`${pinned}.sha256`)).toBe(false);
		expect(statSync(pinned).mode & 0o111).not.toBe(0);
		expect(checkedSourceBinary(NAME, context)._unsafeUnwrap()).toBe(pinned);
	});

	it("downloads nothing the second time", async () => {
		const context = withRelease(fixture());
		await fetchSourceTool(NAME, { context, fetch: fakeFetch(BYTES).fetch });
		const again = fakeFetch(BYTES);

		const result = await fetchSourceTool(NAME, {
			context,
			fetch: again.fetch,
		});

		expect(result._unsafeUnwrap()).toBe("already installed");
		expect(again.urls).toEqual([]);
	});

	it("refuses a download whose SHA-256 is not pinned, and leaves no file", async () => {
		const context = withRelease(fixture());
		const result = await fetchSourceTool(NAME, {
			context,
			fetch: fakeFetch(OTHER_BYTES).fetch,
		});

		expect(result._unsafeUnwrapErr()).toMatch(
			/hashes to [0-9a-f]{64}, but pin\.json pins/
		);
		expect(existsSync(pinnedPath(context))).toBe(false);
		expect(partialsIn(context)).toEqual([]);
	});

	it("refuses an HTTP error, and leaves no file", async () => {
		const context = withRelease(fixture());
		const result = await fetchSourceTool(NAME, {
			context,
			fetch: fakeFetch(BYTES, 404).fetch,
		});

		expect(result._unsafeUnwrapErr()).toMatch(/HTTP 404/);
		expect(existsSync(pinnedPath(context))).toBe(false);
	});

	it("refuses a fetch that rejects, and leaves no file", async () => {
		const context = withRelease(fixture());
		const result = await fetchSourceTool(NAME, {
			context,
			fetch: fakeFetch(new Error("offline")).fetch,
		});

		expect(result._unsafeUnwrapErr()).toMatch(/offline/);
		expect(existsSync(pinnedPath(context))).toBe(false);
	});

	it("never rejects when fetch throws synchronously", async () => {
		const context = withRelease(fixture());
		const result = await fetchSourceTool(NAME, {
			context,
			fetch: () => {
				throw new Error("sync failure");
			},
		});

		expect(result.isErr()).toBe(true);
	});

	it("returns an error, not a rejection, when the pinned path is a directory", async () => {
		const context = withRelease(fixture());
		mkdirSync(pinnedPath(context), { recursive: true });

		const result = await fetchSourceTool(NAME, {
			context,
			fetch: fakeFetch(BYTES).fetch,
		});

		expect(result.isErr()).toBe(true);
		expect(partialsIn(context)).toEqual([]);
	});

	it("installs when two calls run at once", async () => {
		const context = withRelease(fixture());
		const first = fetchSourceTool(NAME, {
			context,
			fetch: fakeFetch(BYTES).fetch,
		});
		const second = fetchSourceTool(NAME, {
			context,
			fetch: fakeFetch(BYTES).fetch,
		});

		const [one, two] = await Promise.all([first, second]);

		expect(one.isOk()).toBe(true);
		expect(two.isOk()).toBe(true);
		expect(readFileSync(pinnedPath(context))).toEqual(Buffer.from(BYTES));
		expect(partialsIn(context)).toEqual([]);
	});

	it("reports builds from other sources, and downloads nothing", async () => {
		const context = withRelease(fixture(), undefined, "f".repeat(64));
		const { fetch, urls } = fakeFetch(BYTES);

		const result = await fetchSourceTool(NAME, { context, fetch });

		expect(result._unsafeUnwrap()).toEqual({
			skipped: {
				kind: "sources",
				message: sourcesChangedMessage(NAME),
			},
		});
		expect(urls).toEqual([]);
	});

	it("reports no pinned release when the tool has none, and downloads nothing", async () => {
		const context = fixture();
		const { fetch, urls } = fakeFetch(BYTES);

		const result = await fetchSourceTool(NAME, { context, fetch });

		expect(result._unsafeUnwrap()).toEqual({
			skipped: { kind: "release", message: noReleaseMessage(NAME) },
		});
		expect(urls).toEqual([]);
	});

	it("reports no build when the release has no row for this platform, and downloads nothing", async () => {
		const context = withRelease(fixture(), {
			"other-os": { asset: "tool-other-os", sha256: sha256Hex(BYTES) },
		});
		const { fetch, urls } = fakeFetch(BYTES);

		const result = await fetchSourceTool(NAME, { context, fetch });

		expect(result._unsafeUnwrap()).toEqual({
			skipped: {
				kind: "platform",
				message: noPlatformBuildMessage(NAME, "test-os"),
			},
		});
		expect(urls).toEqual([]);
	});

	it("keeps a local build under the same digest and does not download over it", async () => {
		const context = withRelease(fixture());
		recordLocalBuild(context, NAME, OTHER_BYTES);
		const { fetch, urls } = fakeFetch(BYTES);

		const result = await fetchSourceTool(NAME, { context, fetch });

		expect(result._unsafeUnwrap()).toBe("already installed");
		expect(urls).toEqual([]);
		expect(readFileSync(localPath(context))).toEqual(
			Buffer.from(OTHER_BYTES)
		);
	});

	it("refuses a pinned file with other bytes beside a self-made record, and downloads the right file", async () => {
		const context = withRelease(fixture());
		mkdirSync(join(pinnedPath(context), ".."), { recursive: true });
		writeFileSync(pinnedPath(context), OTHER_BYTES);
		writeFileSync(
			`${pinnedPath(context)}.sha256`,
			`${sha256Hex(OTHER_BYTES)}\n`
		);

		expect(checkedSourceBinary(NAME, context)._unsafeUnwrapErr()).toMatch(
			/hashes to [0-9a-f]{64}, but pin\.json pins [0-9a-f]{64}; run 'bun run native:fetch'/
		);
		const { fetch, urls } = fakeFetch(BYTES);
		const result = await fetchSourceTool(NAME, { context, fetch });

		expect(result._unsafeUnwrap()).toBe("installed");
		expect(urls).toEqual([URL]);
		expect(readFileSync(pinnedPath(context))).toEqual(Buffer.from(BYTES));
	});

	it("refuses an installed file once the pinned SHA-256 changes, and fetches it again", async () => {
		const context = withRelease(fixture());
		await fetchSourceTool(NAME, { context, fetch: fakeFetch(BYTES).fetch });
		const changed = withRelease(context, {
			"test-os": { asset: ASSET, sha256: sha256Hex(OTHER_BYTES) },
		});
		expect(checkedSourceBinary(NAME, changed).isErr()).toBe(true);
		const { fetch, urls } = fakeFetch(OTHER_BYTES);

		const result = await fetchSourceTool(NAME, { context: changed, fetch });

		expect(result._unsafeUnwrap()).toBe("installed");
		expect(urls).toEqual([URL]);
		expect(readFileSync(pinnedPath(changed))).toEqual(
			Buffer.from(OTHER_BYTES)
		);
	});
});
