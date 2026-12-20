/**
 * A cache on disk of what is derived from one file's text alone: the imports that
 * `graph.ts` extracts, the barrel information of `barrels.ts` and the scan of
 * `passedScan.ts`. A result is found again by a key that holds the content's
 * SHA-256, the file's extension and path facts, the digest of the module that
 * computes it, and `Bun.version`; a change of that module changes the key.
 *
 * Nothing about the repository's state comes from here: which files exist, what a
 * specifier resolves to and what the files contain are read on every run. A missing,
 * damaged or unwritable file means every value is computed, as without a cache.
 */
import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { removeLeftovers, storeDirectoryOf } from "./passedStore.ts";
import {
	parseJsonOrUndefined,
	sha256,
	sha256Fields,
	valueOrUndefined,
} from "./shared.ts";

/** Bump when the file's layout changes: an old file then counts as absent. */
const FORMAT = 1;
/**
 * The most entries kept. A run keeps every entry it used (about 8,000), then the newest of the
 * others, so that a few worktrees on different code can share it. Each run reads the whole file, so a much larger one would cost what it saves.
 */
export const SCAN_CACHE_LIMIT = 20_000;
const FILE_NAME = "jos-check-affected-scan.json";

/** What a key is for. Each kind names the module whose text decides its results. */
export type ScanKind = "dependencies" | "moduleInfo" | "scan" | "skeleton";

const KIND_MODULE: Record<ScanKind, string> = {
	dependencies: "graph.ts",
	moduleInfo: "barrels.ts",
	scan: "passedScan.ts",
	skeleton: "skeleton.ts",
};
/** Every key depends on this module too: it decides how the cache reads and writes. */
const OWN_MODULE = "scanCache.ts";
const RELATIVE_IMPORT = /\bfrom\s+"\.\/([^"]+)"/g;
const MODULE_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));

type Entry = { used: number; value: unknown };

export type ScanCache = {
	file: string;
	entries: Map<string, Entry>;
	/** Keys that this run looked up or stored. */
	touched: Set<string>;
	/** True when this run stored an entry that was not on disk. */
	dirty: boolean;
};

/** The cache file beside the pass records of the repository, or undefined outside git. */
export function scanCacheFileOf(repositoryRoot: string): string | undefined {
	const store = storeDirectoryOf(repositoryRoot, undefined);
	return store === undefined
		? undefined
		: path.join(path.dirname(store), FILE_NAME);
}

/** The repository's cache, read now, or undefined when the repository has no git directory. */
export function openRepositoryScanCache(
	repositoryRoot: string
): ScanCache | undefined {
	const file = scanCacheFileOf(repositoryRoot);
	return file === undefined ? undefined : openScanCache(file);
}

/**
 * Reads the cache file. Anything unexpected in it is dropped: a damaged file is an
 * empty cache, and an entry without the expected envelope is never looked up.
 */
export function openScanCache(file: string): ScanCache {
	const entries = new Map<string, Entry>();
	const text = valueOrUndefined(() => readFileSync(file, "utf8"));
	const parsed = text === undefined ? undefined : parseJsonOrUndefined(text);
	if (
		isRecord(parsed) &&
		parsed.format === FORMAT &&
		isRecord(parsed.entries)
	) {
		for (const [key, entry] of Object.entries(parsed.entries)) {
			if (
				isRecord(entry) &&
				typeof entry.used === "number" &&
				"value" in entry
			) {
				entries.set(key, { used: entry.used, value: entry.value });
			}
		}
	}
	return { file, entries, touched: new Set(), dirty: false };
}

/** The digest of the module that decides `kind`, and of its relative imports. Undefined when a file cannot be read. */
const digests = new Map<ScanKind, string | undefined>();

function digestOf(kind: ScanKind): string | undefined {
	if (digests.has(kind)) return digests.get(kind);
	const digest = valueOrUndefined(() => {
		const texts = new Map<string, string>();
		const pending = [KIND_MODULE[kind], OWN_MODULE];
		while (pending.length > 0) {
			const name = pending.pop() ?? "";
			if (texts.has(name)) continue;
			const text = readFileSync(
				path.join(MODULE_DIRECTORY, name),
				"utf8"
			);
			texts.set(name, text);
			for (const match of text.matchAll(RELATIVE_IMPORT)) {
				pending.push(String(match.at(1)));
			}
		}
		return sha256Fields(
			[...texts.keys()]
				.sort()
				.flatMap((name) => [name, sha256(texts.get(name) ?? "")])
		);
	});
	digests.set(kind, digest);
	return digest;
}

/**
 * The value for `fields` (content and path facts, see the module comment), from the cache
 * when it holds a valid one, else computed and remembered. `fields` is read only when a
 * cache is in use, so the hash of the content is not made without one.
 */
export function cachedValue<Value>(request: {
	cache: ScanCache | undefined;
	kind: ScanKind;
	fields: () => readonly string[];
	isValid: (value: unknown) => value is Value;
	compute: () => Value;
}): Value {
	const { cache, kind, fields, isValid, compute } = request;
	const digest = cache === undefined ? undefined : digestOf(kind);
	if (cache === undefined || digest === undefined) return compute();
	const key = sha256Fields([kind, digest, Bun.version, ...fields()]);
	cache.touched.add(key);
	const known = cache.entries.get(key);
	if (known !== undefined && isValid(known.value)) return known.value;
	const value = compute();
	cache.entries.set(key, { used: Date.now(), value });
	cache.dirty = true;
	return value;
}

/**
 * Writes the cache when this run stored something new. It keeps the entries this run used,
 * then the newest others up to the limit, and replaces the file atomically. Returns false
 * when nothing was written, whether because the write failed or nothing was new.
 */
export function saveScanCache(cache: ScanCache): boolean {
	if (!cache.dirty) return false;
	const kept = new Map<string, Entry>();
	for (const key of cache.touched) {
		const entry = cache.entries.get(key);
		if (entry !== undefined) kept.set(key, entry);
	}
	const others = [...cache.entries]
		.filter(([key]) => !kept.has(key))
		.sort(([, left], [, right]) => right.used - left.used);
	for (const [key, entry] of others) {
		if (kept.size >= SCAN_CACHE_LIMIT) break;
		kept.set(key, entry);
	}
	const text = JSON.stringify({
		format: FORMAT,
		entries: Object.fromEntries(kept),
	});
	removeLeftovers(
		path.dirname(cache.file),
		`${path.basename(cache.file)}.`,
		Date.now()
	);
	const temporary = `${cache.file}.${process.pid}.${randomUUID()}.tmp`;
	const written = valueOrUndefined(() => {
		writeFileSync(temporary, text);
		renameSync(temporary, cache.file);
		return true;
	});
	if (written === undefined) {
		valueOrUndefined(() => {
			unlinkSync(temporary);
		});
		return false;
	}
	return true;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
