import { errAsync, okAsync } from "neverthrow";
import { expect, test } from "vitest";

import { callInChunks, chunked } from "./chunks.ts";

test("splits into consecutive chunks of at most the size", () => {
	expect(chunked([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
	expect(chunked([], 2)).toEqual([]);
});

test("runs the chunks in order and stops at the first failure", async () => {
	const seen: number[][] = [];
	const done: number[][] = [];
	const result = await callInChunks(
		[1, 2, 3, 4, 5],
		2,
		(chunk) => {
			seen.push(chunk);
			return chunk.includes(3)
				? errAsync({ code: "Refused", message: "No." })
				: okAsync(null);
		},
		(chunk) => done.push(chunk)
	);
	expect(seen).toEqual([
		[1, 2],
		[3, 4],
	]);
	expect(done).toEqual([[1, 2]]);
	expect(result.isErr() && result.error.message).toBe("No.");
});
