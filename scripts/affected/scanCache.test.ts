import { afterEach, describe, expect, test } from "bun:test";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { buildGraph } from "./graph.ts";
import {
	cachedValue,
	openScanCache,
	saveScanCache,
	type ScanCache,
} from "./scanCache.ts";
import { sha256 } from "./shared.ts";

const roots: string[] = [];

afterEach(() => {
	for (const root of roots.splice(0)) {
		rmSync(root, { recursive: true, force: true });
	}
});

function temporaryDirectory(): string {
	const root = mkdtempSync(path.join(tmpdir(), "jos-scancache-"));
	roots.push(root);
	return root;
}

/** The shape of a stored cache file, as far as the tests read it. */
type Stored = { format: number; entries: Record<string, { value: unknown }> };

function storedOf(file: string): Stored {
	return JSON.parse(readFileSync(file, "utf8")) as Stored;
}

/** A graph map as a string with its targets sorted, so two graphs compare by value. */
function entriesOf(map: Map<string, Set<string>>): string {
	return JSON.stringify(
		[...map].map(([name, targets]) => [name, [...targets].sort()])
	);
}

function isNumber(value: unknown): value is number {
	return typeof value === "number";
}

/** A value computed from `source` and `extension`, with a counter of the times it was computed. */
function lengthOf(
	cache: ScanCache | undefined,
	source: string,
	extension: string,
	counter: { computed: number }
): number {
	return cachedValue({
		cache,
		kind: "moduleInfo",
		fields: () => [sha256(source), extension],
		isValid: isNumber,
		compute: () => {
			counter.computed += 1;
			return source.length + extension.length;
		},
	});
}

function writeRepository(root: string, files: Record<string, string>): void {
	mkdirSync(path.join(root, "scripts"), { recursive: true });
	for (const [name, text] of Object.entries(files)) {
		writeFileSync(path.join(root, "scripts", name), text);
	}
}

describe("scan cache", () => {
	test("a second run reads the value back instead of computing it", () => {
		const file = path.join(temporaryDirectory(), "cache.json");
		const first = { computed: 0 };
		lengthOf(openScanCache(file), "abc", ".ts", first);
		const cold = openScanCache(file);
		lengthOf(cold, "abc", ".ts", first);
		expect(saveScanCache(cold)).toBe(true);

		const warm = { computed: 0 };
		expect(lengthOf(openScanCache(file), "abc", ".ts", warm)).toBe(6);
		expect(warm.computed).toBe(0);
	});

	test("a damaged cache file is an empty cache, and it is replaced on the next save", () => {
		const file = path.join(temporaryDirectory(), "cache.json");
		writeFileSync(file, "{ not json");
		const counter = { computed: 0 };
		const cache = openScanCache(file);
		expect(cache.entries.size).toBe(0);
		expect(lengthOf(cache, "abc", ".ts", counter)).toBe(6);
		expect(saveScanCache(cache)).toBe(true);
		expect(storedOf(file).format).toBe(1);
	});

	test("an entry of the wrong shape is never used", () => {
		const file = path.join(temporaryDirectory(), "cache.json");
		const seed = openScanCache(file);
		lengthOf(seed, "abc", ".ts", { computed: 0 });
		saveScanCache(seed);
		const stored = storedOf(file);
		for (const entry of Object.values(stored.entries) as {
			value: unknown;
		}[]) {
			entry.value = "not a number";
		}
		writeFileSync(file, JSON.stringify(stored));

		const counter = { computed: 0 };
		expect(lengthOf(openScanCache(file), "abc", ".ts", counter)).toBe(6);
		expect(counter.computed).toBe(1);
	});

	test("a file whose content changed under the same name gets a new value", () => {
		const root = temporaryDirectory();
		const file = path.join(root, "cache.json");
		writeRepository(root, {
			"a.ts": 'import "./b.ts";\n',
			"b.ts": "export const b = 1;\n",
			"c.ts": "export const c = 1;\n",
		});
		buildGraph(root, [], openScanCache(file));
		writeRepository(root, { "a.ts": 'import "./c.ts";\n' });
		const cache = openScanCache(file);
		const graph = buildGraph(root, [], cache);
		expect([...(graph.dependencies.get("scripts/a.ts") ?? [])]).toEqual([
			"scripts/c.ts",
		]);
	});

	test("the same content under two extensions gets two values", () => {
		const file = path.join(temporaryDirectory(), "cache.json");
		const first = openScanCache(file);
		const ts = { computed: 0 };
		const css = { computed: 0 };
		expect(lengthOf(first, "x", ".ts", ts)).toBe(4);
		expect(lengthOf(first, "x", ".css", css)).toBe(5);
		saveScanCache(first);

		const again = openScanCache(file);
		const warmTs = { computed: 0 };
		const warmCss = { computed: 0 };
		expect(lengthOf(again, "x", ".css", warmCss)).toBe(5);
		expect(lengthOf(again, "x", ".ts", warmTs)).toBe(4);
		expect(warmTs.computed + warmCss.computed).toBe(0);
	});

	test("a cache in a read-only directory is computed as without one", () => {
		const root = temporaryDirectory();
		const directory = path.join(root, "locked");
		mkdirSync(directory);
		const file = path.join(directory, "cache.json");
		const cache = openScanCache(file);
		lengthOf(cache, "abc", ".ts", { computed: 0 });
		Bun.spawnSync(["chmod", "555", directory]);
		try {
			expect(lengthOf(cache, "abc", ".ts", { computed: 0 })).toBe(6);
			const isSaved = saveScanCache(cache);
			// A root user writes into a read-only directory, so the outcome is only checked without root.
			if (process.getuid?.() !== 0) expect(isSaved).toBe(false);
		} finally {
			Bun.spawnSync(["chmod", "755", directory]);
		}
	});

	test("a graph built from a warm cache equals one built cold", () => {
		const root = temporaryDirectory();
		const file = path.join(root, "cache.json");
		writeRepository(root, {
			"a.ts": 'import { b } from "./b.ts";\nexport const a = b;\n',
			"b.ts": 'export const b = 1;\nexport const d = import("./c.ts");\n',
			"c.ts": "export const c = 1;\n",
		});
		const cold = openScanCache(file);
		const coldGraph = buildGraph(root, [], cold);
		saveScanCache(cold);
		const warmGraph = buildGraph(root, [], openScanCache(file));
		const plain = buildGraph(root, []);
		for (const key of [
			"dependencies",
			"globDependencies",
			"onDemandDependencies",
			"dependents",
		] as const) {
			expect(entriesOf(warmGraph[key])).toBe(entriesOf(coldGraph[key]));
			expect(entriesOf(plain[key])).toBe(entriesOf(coldGraph[key]));
		}
	});
});
