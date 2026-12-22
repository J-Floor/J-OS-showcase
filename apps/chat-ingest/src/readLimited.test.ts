import { describe, expect, it } from "vitest";

import { readLimited } from "./readLimited.ts";

async function* sizes(...parts: number[]): AsyncGenerator<Uint8Array> {
	for (const size of parts) {
		await Promise.resolve();
		yield new Uint8Array(size).fill(1);
	}
}

describe("readLimited", () => {
	it("returns every byte when the stream fits", async () => {
		const bytes = await readLimited(sizes(3, 4), 10);
		expect(bytes?.byteLength).toBe(7);
	});
	it("accepts a total exactly at the limit", async () => {
		const bytes = await readLimited(sizes(4, 6), 10);
		expect(bytes?.byteLength).toBe(10);
	});
	it("stops reading at the first chunk that passes the limit", async () => {
		const pulled: number[] = [];
		async function* counted(): AsyncGenerator<Uint8Array> {
			for (const size of [4, 4, 4, 4]) {
				await Promise.resolve();
				pulled.push(size);
				yield new Uint8Array(size);
			}
		}
		expect(await readLimited(counted(), 10)).toBeNull();
		expect(pulled).toHaveLength(3);
	});
});
