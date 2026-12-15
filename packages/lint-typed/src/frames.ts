/**
 * Decodes the framed output of `tsrs-lint headless`: each frame is a 4-byte
 * little-endian length, a 1-byte type, then `length` bytes of JSON.
 */
import { err, ok, Result } from "neverthrow";

const LENGTH_BYTES = 4;
const TYPE_BYTES = 1;
const HEADER_BYTES = LENGTH_BYTES + TYPE_BYTES;
const UNKNOWN_TYPE = -1;

/** The frame types the binary writes. */
export const FRAME = { error: 0, diagnostic: 1, timing: 2 } as const;

/** One of the FRAME values. */
type FrameType = (typeof FRAME)[keyof typeof FRAME];

const FRAME_TYPES: readonly number[] = Object.values(FRAME);

type Frame = { type: FrameType; body: unknown };

/** Why a frame body is not JSON. It carries no text, as the body may be large. */
type InvalidJson = "InvalidJson";

/** Why the output is not a well-formed frame list. */
export type FrameError = "Truncated" | "UnknownType" | InvalidJson;

const decoder = new TextDecoder();

const parseBody = Result.fromThrowable(
	(text: string): unknown => JSON.parse(text),
	(): InvalidJson => "InvalidJson"
);

function isFrameType(type: number): type is FrameType {
	return FRAME_TYPES.includes(type);
}

function decodeFrame(
	buffer: Uint8Array,
	offset: number
): Result<{ frame: Frame; next: number }, FrameError> {
	if (buffer.length - offset < HEADER_BYTES) return err("Truncated");
	const view = new DataView(
		buffer.buffer,
		buffer.byteOffset,
		buffer.byteLength
	);
	const length = view.getUint32(offset, true);
	const type = buffer[offset + LENGTH_BYTES] ?? UNKNOWN_TYPE;
	if (!isFrameType(type)) return err("UnknownType");
	const start = offset + HEADER_BYTES;
	const end = start + length;
	if (end > buffer.length) return err("Truncated");
	const body = parseBody(decoder.decode(buffer.subarray(start, end)));
	return body.isErr()
		? err(body.error)
		: ok({ frame: { type, body: body.value }, next: end });
}

/** Every frame in `buffer`, in order. Any malformed frame fails the whole list. */
export function decodeFrames(buffer: Uint8Array): Result<Frame[], FrameError> {
	const frames: Frame[] = [];
	let offset = 0;
	while (offset < buffer.length) {
		const decoded = decodeFrame(buffer, offset);
		if (decoded.isErr()) return err(decoded.error);
		frames.push(decoded.value.frame);
		offset = decoded.value.next;
	}
	return ok(frames);
}
