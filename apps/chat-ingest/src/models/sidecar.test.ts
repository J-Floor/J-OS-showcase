import type { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";

import { afterEach, describe, expect, it, vi } from "vitest";

import { describeModelError } from "./errors.ts";
import { createSidecar } from "./sidecar.ts";

function fakeSpawner(stdout: string, code: number) {
	const sent: string[] = [];
	const spawner = (() => {
		const child = new EventEmitter() as EventEmitter & {
			stdout: PassThrough;
			stdin: PassThrough;
		};
		child.stdout = new PassThrough();
		child.stdin = new PassThrough();
		child.stdin.on("data", (chunk: Buffer) => sent.push(chunk.toString()));
		child.stdin.on("end", () => {
			child.stdout.end(stdout);
			child.stdout.on("end", () => child.emit("close", code));
			child.stdout.resume();
		});
		return child;
	}) as unknown as typeof spawn;
	return { spawner, sent };
}

type FakeChild = EventEmitter & {
	stdout: PassThrough;
	stdin: PassThrough;
	kill: ReturnType<typeof vi.fn>;
};

function idleSpawner() {
	const child = new EventEmitter() as FakeChild;
	child.stdout = new PassThrough();
	child.stdin = new PassThrough();
	child.kill = vi.fn();
	const spawner = (() => child) as unknown as typeof spawn;
	return { spawner, child };
}

describe("createSidecar", () => {
	afterEach(() => vi.useRealTimers());

	it("sends the op and items on stdin and parses stdout", async () => {
		const { spawner, sent } = fakeSpawner('{"a":"2026-12-03"}', 0);
		const dates = await createSidecar(["python", "x.py"], spawner).dates([
			{ id: "a", phrase: "Thursday", base: "2026-11-27T10:00:00" },
		]);
		expect(dates._unsafeUnwrap()).toEqual({ a: "2026-12-03" });
		expect(JSON.parse(sent.join(""))).toEqual({
			op: "dates",
			items: [
				{ id: "a", phrase: "Thursday", base: "2026-11-27T10:00:00" },
			],
		});
	});

	it("fails with the exit code only", async () => {
		const { spawner } = fakeSpawner("secret chat text", 3);
		const error = await createSidecar(["python", "x.py"], spawner).spans([
			{ id: "a", text: "t", labels: {} },
		]);
		expect(describeModelError(error._unsafeUnwrapErr())).toBe(
			"sidecar spans exited 3"
		);
	});

	it("reports a throwing spawner as an unexpected error", async () => {
		const spawner = (() => {
			throw new Error("spawn exploded");
		}) as unknown as typeof spawn;
		const result = await createSidecar(["python", "x.py"], spawner).dates(
			[]
		);
		expect(result._unsafeUnwrapErr()).toEqual({
			kind: "unexpected",
			message: "spawn exploded",
		});
	});

	it("fails an empty command", async () => {
		const { spawner } = fakeSpawner("{}", 0);
		const result = await createSidecar([], spawner).dates([]);
		expect(describeModelError(result._unsafeUnwrapErr())).toContain(
			"empty"
		);
	});

	it("fails with the error code when the child fails to start", async () => {
		const { spawner, child } = idleSpawner();
		const pending = createSidecar(["python", "x.py"], spawner).dates([]);
		child.emit(
			"error",
			Object.assign(new Error("secret path"), { code: "ENOENT" })
		);
		const error = await pending;
		expect(describeModelError(error._unsafeUnwrapErr())).toBe(
			"sidecar dates failed: ENOENT"
		);
	});

	it("fails with the error code when stdin breaks", async () => {
		const { spawner, child } = idleSpawner();
		const pending = createSidecar(["python", "x.py"], spawner).dates([]);
		child.stdin.emit(
			"error",
			Object.assign(new Error("secret"), { code: "EPIPE" })
		);
		const error = await pending;
		expect(describeModelError(error._unsafeUnwrapErr())).toBe(
			"sidecar dates failed: EPIPE"
		);
	});

	it("fails with a fixed message on invalid JSON, without a snippet", async () => {
		const { spawner } = fakeSpawner("secret chat text", 0);
		const error = await createSidecar(["python", "x.py"], spawner).dates(
			[]
		);
		expect(describeModelError(error._unsafeUnwrapErr())).toBe(
			"sidecar dates returned invalid JSON"
		);
	});

	it("kills the child and fails when it runs past the timeout", async () => {
		vi.useFakeTimers();
		const { spawner, child } = idleSpawner();
		const pending = createSidecar(["python", "x.py"], spawner, 1000).spans(
			[]
		);
		await vi.advanceTimersByTimeAsync(1000);
		const error = await pending;
		expect(describeModelError(error._unsafeUnwrapErr())).toBe(
			"sidecar spans timed out"
		);
		expect(child.kill).toHaveBeenCalledOnce();
	});
});
