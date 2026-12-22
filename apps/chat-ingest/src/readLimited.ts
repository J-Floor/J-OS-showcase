/**
 * Reads chunks until the running total would pass `max` bytes. Over the limit
 * it stops at that chunk (the stream is cancelled) and returns null, so a
 * large body is never held in full.
 */
export async function readLimited(
	chunks: AsyncIterable<Uint8Array>,
	max: number
): Promise<Uint8Array | null> {
	const parts: Uint8Array[] = [];
	let total = 0;
	for await (const chunk of chunks) {
		total += chunk.byteLength;
		if (total > max) return null;
		parts.push(chunk);
	}
	const bytes = new Uint8Array(total);
	let offset = 0;
	for (const part of parts) {
		bytes.set(part, offset);
		offset += part.byteLength;
	}
	return bytes;
}
