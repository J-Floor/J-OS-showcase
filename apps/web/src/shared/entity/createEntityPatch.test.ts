import { ConvexError } from "convex/values";
import type { Result } from "neverthrow";
import { createRoot, createSignal } from "solid-js";
import { afterEach, expect, test, vi } from "vitest";

const tracked = vi.hoisted(() => ({
	/** The Retry the save status would call, as the last settle received it. */
	retry: undefined as (() => void) | undefined,
	track: vi.fn((scope: string) => ({
		scope,
		clear: vi.fn(),
		pending: vi.fn(),
		// The tracker hears a failure as a rejection, and handles it.
		settle: (outcome: Promise<unknown>, retry: () => void) => {
			tracked.retry = retry;
			outcome.catch(() => null);
		},
	})),
}));

vi.mock("@j-os/design-system", () => ({
	useSaveTracker: () => ({ track: tracked.track }),
}));

const toasts = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("../toaster.ts", () => ({ toaster: toasts }));

import { flush } from "../../../test-stubs/uiHelpers.ts";
import type { ClientError } from "../../lib/call.ts";

import { createEntityPatch } from "./createEntityPatch.ts";

afterEach(() => {
	tracked.track.mockClear();
	toasts.create.mockClear();
});

const REFUSAL = { code: "Forbidden", message: "Not allowed." };

function refused(): Promise<never> {
	return Promise.reject(new ConvexError(REFUSAL));
}

function deferred<Value>() {
	let resolve!: (value: Value) => void;
	const promise = new Promise<Value>((resolvePromise) => {
		resolve = resolvePromise;
	});
	return { promise, resolve };
}

type Patch = { name?: string };

function setup(
	write: Parameters<typeof createEntityPatch<Patch>>[0]["write"],
	isOpen = true
) {
	return createRoot((dispose) => {
		const [key, setKey] = createSignal("row1");
		const entity = createEntityPatch<Patch>({
			key,
			write,
			isOpen: () => isOpen,
		});
		return { ...entity, setKey, dispose };
	});
}

test("a failing save shows its message, and a later success clears it", async () => {
	let isFailing = true;
	const entity = setup(() => (isFailing ? refused() : Promise.resolve(null)));
	void entity.patch({ name: "A" });
	await flush();
	expect(entity.error()).toBe("Not allowed.");
	isFailing = false;
	void entity.patch({ name: "B" });
	await flush();
	expect(entity.error()).toBeNull();
	entity.dispose();
});

test("saves to the row the change was made on, and reports each change once", async () => {
	const write = vi.fn((key: string, change: Patch) =>
		Promise.resolve({ key, change })
	);
	const entity = setup(write);
	void entity.patch({ name: "A" });
	entity.setKey("row2");
	void entity.patch({ name: "B" });
	await flush();
	expect(write.mock.calls).toEqual([
		["row1", { name: "A" }],
		["row2", { name: "B" }],
	]);
	expect(tracked.track).toHaveBeenCalledTimes(2);
	expect(tracked.track).toHaveBeenCalledWith("name");
	entity.dispose();
});

test("a refusal that lands after the key changed is dropped", async () => {
	const late = deferred<null>();
	const entity = setup(() => late.promise.then(refused));
	void entity.patch({ name: "A" });
	entity.setKey("row2");
	late.resolve(null);
	await flush();
	expect(entity.error()).toBeNull();
	entity.dispose();
});

test("a failure once the sheet has closed toasts", async () => {
	const entity = setup(refused, false);
	void entity.patch({ name: "A" });
	await flush();
	expect(toasts.create).toHaveBeenCalledWith(
		expect.objectContaining({ title: "Not allowed." })
	);
	entity.dispose();
});

test("onAttempt hears the Result of the save", async () => {
	const entity = setup(() => refused());
	const heard = vi.fn<(result: Result<unknown, ClientError>) => void>();
	void entity.patch({ name: "A" }, undefined, heard);
	await flush();
	expect(heard).toHaveBeenCalledTimes(1);
	expect(heard.mock.calls[0][0].isErr()).toBe(true);
	expect(heard.mock.calls[0][0]._unsafeUnwrapErr().code).toBe("Forbidden");
	entity.dispose();
});

test("patch resolves with an Ok when the write succeeds", async () => {
	const entity = setup(() => Promise.resolve(null));
	const result = await entity.patch({ name: "x" });
	expect(result.isOk()).toBe(true);
	entity.dispose();
});

test("patch with an explicit key writes to that row, even after the current key moved", async () => {
	const write = vi.fn((key: string, change: Patch) =>
		Promise.resolve({ key, change })
	);
	const entity = setup(write);
	entity.setKey("row2");
	await entity.patch({ name: "A" }, "row1");
	expect(write).toHaveBeenCalledExactlyOnceWith("row1", { name: "A" });
	expect(tracked.track).toHaveBeenCalledWith("name");
	entity.dispose();
});

test("a refusal for an explicit row that is no longer shown stays out of the error area", async () => {
	const entity = setup(refused);
	entity.setKey("row2");
	const result = await entity.patch({ name: "A" }, "row1");
	expect(result.isErr()).toBe(true);
	expect(entity.error()).toBeNull();
	entity.dispose();
});

test("patch resolves with an Err when the write is refused", async () => {
	const entity = setup(refused);
	const result = await entity.patch({ name: "x" });
	expect(result.isErr()).toBe(true);
	expect(result._unsafeUnwrapErr().code).toBe("Forbidden");
	entity.dispose();
});

test("a failure the server did not explain reads as failedMessage", async () => {
	const entity = createRoot((dispose) => {
		const built = createEntityPatch<Patch>({
			key: () => "row1",
			write: () => Promise.reject(new Error("socket closed")),
			isOpen: () => true,
			failedMessage: "Could not change the email.",
		});
		return { ...built, dispose };
	});
	const result = await entity.patch({ name: "A" });
	expect(result._unsafeUnwrapErr().message).toBe(
		"Could not change the email."
	);
	expect(entity.error()).toBe("Could not change the email.");
	entity.dispose();
});

test("Retry after the row key moved writes to the original row", async () => {
	let sends = 0;
	const write = vi.fn((key: string, change: Patch) => {
		sends += 1;
		return sends === 1 ? refused() : Promise.resolve({ key, change });
	});
	const entity = setup(write);
	void entity.patch({ name: "A" });
	await flush();
	entity.setKey("row2");
	tracked.retry?.();
	await flush();
	expect(write.mock.calls).toEqual([
		["row1", { name: "A" }],
		["row1", { name: "A" }],
	]);
	entity.dispose();
});
