import { okAsync, type ResultAsync } from "neverthrow";

import type { ClientError } from "./call.ts";

/** `items` in consecutive chunks of at most `size`. `size` must be at least 1. */
export function chunked<Item>(items: readonly Item[], size: number): Item[][] {
	return Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
		items.slice(index * size, (index + 1) * size)
	);
}

/**
 * Runs `run` on each chunk of `items`, one after the other, and stops at the
 * first failure. Each chunk is one all-or-nothing batch mutation; a selection
 * larger than the server's bound becomes several. `onChunkDone` hears each
 * chunk that went through, so a retry can skip it.
 */
export function callInChunks<Item>(
	items: readonly Item[],
	size: number,
	run: (chunk: Item[]) => ResultAsync<unknown, ClientError>,
	onChunkDone?: (chunk: Item[]) => void
): ResultAsync<void, ClientError> {
	return chunked(items, size).reduce<ResultAsync<void, ClientError>>(
		(previous, chunk) =>
			previous.andThen(() =>
				run(chunk).map(() => {
					onChunkDone?.(chunk);
				})
			),
		okAsync(undefined)
	);
}
