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

/** A source addon: built from crates in this repository. */
export type SourcePin = {
	crate: string;
	sources: string[];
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
export function loadReleased(name: string): Result<unknown, string>;
export function sourceBuildPath(
	name: string,
	digest: string,
	context?: NativeContext
): string;
export function sourceDigest(
	name: string,
	context?: NativeContext
): Result<string, string>;
export function checkedSourceBinary(
	name: string,
	context?: NativeContext
): Result<string, string>;
export function loadSourceAddon(name: string): Result<unknown, string>;
