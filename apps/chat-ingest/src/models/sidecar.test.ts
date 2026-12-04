import type { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";

import { afterEach, describe, expect, it, vi } from "vitest";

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
		expect(dates).toEqual({ a: "2026-12-03" });
		expect(JSON.parse(sent.join(""))).toEqual({
			op: "dates",
			items: [
				{ id: "a", phrase: "Thursday", base: "2026-11-27T10:00:00" },
			],
		});
	});

	it("rejects with the exit code only", async () => {
		const { spawner } = fakeSpawner("secret chat text", 3);
		const error = await createSidecar(["python", "x.py"], spawner)
			.spans([{ id: "a", text: "t", labels: {} }])
			.catch((caught: unknown) => caught as Error);
		expect(error.message).toBe("sidecar spans exited 3");
	});

	it("rejects an empty command", async () => {
		const { spawner } = fakeSpawner("{}", 0);
		await expect(createSidecar([], spawner).dates([])).rejects.toThrow(
			"empty"
		);
	});

	it("rejects with the error code when the child fails to start", async () => {
		const { spawner, child } = idleSpawner();
		const pending = createSidecar(["python", "x.py"], spawner)
			.dates([])
			.catch((caught: unknown) => caught as Error);
		child.emit(
			"error",
			Object.assign(new Error("secret path"), { code: "ENOENT" })
		);
		const error = await pending;
		expect(error.message).toBe("sidecar dates failed: ENOENT");
	});

	it("rejects with the error code when stdin breaks", async () => {
		const { spawner, child } = idleSpawner();
		const pending = createSidecar(["python", "x.py"], spawner)
			.dates([])
			.catch((caught: unknown) => caught as Error);
		child.stdin.emit(
			"error",
			Object.assign(new Error("secret"), { code: "EPIPE" })
		);
		const error = await pending;
		expect(error.message).toBe("sidecar dates failed: EPIPE");
	});

	it("rejects with a fixed message on invalid JSON, without a snippet", async () => {
		const { spawner } = fakeSpawner("secret chat text", 0);
		const error = await createSidecar(["python", "x.py"], spawner)
			.dates([])
			.catch((caught: unknown) => caught as Error);
		expect(error.message).toBe("sidecar dates returned invalid JSON");
	});

	it("kills the child and rejects when it runs past the timeout", async () => {
		vi.useFakeTimers();
		const { spawner, child } = idleSpawner();
		const pending = createSidecar(["python", "x.py"], spawner, 1000)
			.spans([])
			.catch((caught: unknown) => caught as Error);
		await vi.advanceTimersByTimeAsync(1000);
		const error = await pending;
		expect(error.message).toBe("sidecar spans timed out");
		expect(child.kill).toHaveBeenCalledOnce();
	});
});
