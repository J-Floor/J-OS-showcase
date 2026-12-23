import type { Result } from "neverthrow";

/** One platform's archive of a released addon. */
export type ReleasePlatform = {
	asset: string;
	sha256: string;
	binary: string;
	binarySha256: string;
	treeSha256: string;
};

/** A released addon: one archive per platform from a fork release. */
export type ReleasePin = {
	repo: string;
	tag: string;
	rev: string;
	entry: string;
	/** The fork's script that builds one platform's archive. */
	build: string;
	platforms: Record<string, ReleasePlatform>;
};

/** One platform's prebuilt file of a source tool's release. */
export type SourceReleasePlatform = {
	asset: string;
	sha256: string;
};

/** The release of a source tool's sources: one prebuilt file per platform. */
export type SourceRelease = {
	repo: string;
	tag: string;
	sourceDigest: string;
	platforms: Record<string, SourceReleasePlatform>;
};

/**
 * A tool built from crates in this repository: an `addon` is a Node module
 * (`<name>.node`), a `binary` is a program (`<name>`, `<name>.exe` on Windows).
 * `release` is absent until CI publishes the first build.
 */
export type SourcePin = {
	crate: string;
	kind: "addon" | "binary";
	sources: string[];
	release?: SourceRelease;
};

export type Pins = {
	released: Record<string, ReleasePin>;
	source: Record<string, SourcePin>;
};

/** Where addons are pinned, installed and built, and for which platform. */
export type NativeContext = {
	pins: Pins;
	repositoryRoot: string;
	cacheRoot: string;
	platform: string;
};

export const REPO_ROOT: string;
export const CACHE_ROOT: string;
export const DEFAULT_CONTEXT: NativeContext;
export function platformKey(): string;
export function sha256Hex(bytes: Uint8Array): string;
export function treeDigest(base: string, files: string[]): string;
export function directoryDigest(directory: string): string;
export function sourceFiles(
	repositoryRoot: string,
	sources: string[]
): Result<string[], string>;
export function unpinnedPlatform(
	name: string,
	entry: ReleasePin,
	platform: string
): string;
export function releasePlatform(
	name: string,
	context?: NativeContext
): Result<{ entry: ReleasePin; platform: ReleasePlatform }, string>;
export function releaseDirectory(
	name: string,
	platform: { sha256: string },
	context?: NativeContext
): string;
export function checkedReleaseEntry(
	name: string,
	context?: NativeContext
): Result<string, string>;
export function checkedReleaseBinary(
	name: string,
	context?: NativeContext
): Result<string, string>;
export function loadReleased(name: string): Result<unknown, string>;
/** The pinned release's build for one platform: its repo, its tag and its row. */
export type PinnedBuild = SourceReleasePlatform & {
	repo: string;
	tag: string;
};

/**
 * Why a source tool has no pinned build to use: no release, a release of
 * other sources, or no build for this platform.
 */
export type PinGap = {
	kind: "release" | "sources" | "platform";
	message: string;
};

export const EXECUTABLE_MODE: number;
export function isWindows(platform: string): boolean;
export function buildSuffix(
	kind: SourcePin["kind"] | undefined,
	platform: string
): string;
export function sourceEntry(
	name: string,
	context?: NativeContext
): Result<SourcePin, string>;
export function pinnedBuildRow(
	name: string,
	digest: string,
	context?: NativeContext
): Result<PinnedBuild, PinGap>;
export function sourceBuildPath(
	name: string,
	digest: string,
	context?: NativeContext
): string;
export function sourceDigest(
	name: string,
	context?: NativeContext
): Result<string, string>;
export const DOWNLOAD_TIMEOUT_MS: number;
export function sourcesChangedMessage(name: string): string;
export function noReleaseMessage(name: string): string;
export function noPlatformBuildMessage(name: string, platform: string): string;
export function notInstalledMessage(name: string): string;
export function pinnedBuildPath(
	name: string,
	digest: string,
	context?: NativeContext
): string;
export function checkedSourceBinary(
	name: string,
	context?: NativeContext
): Result<string, string>;
export function loadSourceAddon(name: string): Result<unknown, string>;
