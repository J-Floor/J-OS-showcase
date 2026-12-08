import { describe, expect, test } from "bun:test";

import type { Result } from "neverthrow";

import { decodeFrames, type FrameError } from "./frames.ts";

const LENGTH_BYTES = 4;
const encoder = new TextEncoder();

/** One frame as the headless binary writes it: length, type, JSON body. */
function frameBytes(type: number, json: string): Uint8Array {
	const body = encoder.encode(json);
	const out = new Uint8Array(LENGTH_BYTES + 1 + body.length);
	new DataView(out.buffer).setUint32(0, body.length, true);
	out[LENGTH_BYTES] = type;
	out.set(body, LENGTH_BYTES + 1);
	return out;
}

function frame(type: number, body: unknown): Uint8Array {
	return frameBytes(type, JSON.stringify(body));
}

function concat(parts: Uint8Array[]): Uint8Array {
	const total = parts.reduce((sum, part) => sum + part.length, 0);
	const out = new Uint8Array(total);
	let offset = 0;
	for (const part of parts) {
		out.set(part, offset);
		offset += part.length;
	}
	return out;
}

/** The decoded value, or the failure tag when decoding failed. */
function outcome<Value>(result: Result<Value, FrameError>): Value | FrameError {
	return result.match(
		(value) => value,
		(error) => error
	);
}

describe("decodeFrames", () => {
	test("decodes a single diagnostic frame", () => {
		const body = { rule: "must-use-result", kind: 0 };

		expect(outcome(decodeFrames(frame(1, body)))).toEqual([
			{ type: 1, body },
		]);
	});

	test("decodes several frames in order, one per type", () => {
		const buffer = concat([
			frame(2, { ms: 4 }),
			frame(1, { rule: "a" }),
			frame(0, "boom"),
		]);

		expect(outcome(decodeFrames(buffer))).toEqual([
			{ type: 2, body: { ms: 4 } },
			{ type: 1, body: { rule: "a" } },
			{ type: 0, body: "boom" },
		]);
	});

	test("decodes an empty buffer as no frames", () => {
		expect(outcome(decodeFrames(new Uint8Array(0)))).toEqual([]);
	});

	test("reads the body length in bytes, not characters", () => {
		const body = { description: "café 🚀" };

		expect(outcome(decodeFrames(frame(1, body)))).toEqual([
			{ type: 1, body },
		]);
	});

	test("fails on a truncated body", () => {
		const whole = frame(1, { rule: "a" });

		expect(outcome(decodeFrames(whole.subarray(0, whole.length - 1)))).toBe(
			"Truncated"
		);
	});

	test("fails on a truncated header", () => {
		expect(outcome(decodeFrames(new Uint8Array([3, 0, 0])))).toBe(
			"Truncated"
		);
	});

	test("fails on an unknown frame type", () => {
		expect(outcome(decodeFrames(frame(7, {})))).toBe("UnknownType");
	});

	test("fails on a body that is not JSON", () => {
		expect(outcome(decodeFrames(frameBytes(1, "{not json")))).toBe(
			"InvalidJson"
		);
	});
});
