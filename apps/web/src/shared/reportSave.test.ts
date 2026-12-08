// @vitest-environment node
import type { TrackedField } from "@j-os/design-system";
import { err, ok, type Result } from "neverthrow";
import { expect, test, vi } from "vitest";

import type { ClientError } from "../lib/call.ts";

import { reportFirstSave } from "./reportSave.ts";

vi.mock("./toaster.ts", () => ({ toaster: { create: vi.fn() } }));

function fakeField() {
	const settle = vi.fn();
	const field = {
		pending: vi.fn(),
		settle,
		clear: vi.fn(),
	} as unknown as TrackedField;
	return { field, settle };
}

function isShown(): boolean {
	return true;
}

test("returns the first attempt's Result, not a later Retry's", async () => {
	const { field } = fakeField();
	const attempt = vi
		.fn<() => Promise<Result<unknown, ClientError>>>()
		.mockResolvedValueOnce(err({ code: "Refused", message: "No." }))
		.mockResolvedValueOnce(ok(undefined));
	const first = await reportFirstSave(field, attempt, isShown);
	expect(first.isErr()).toBe(true);
	expect(attempt).toHaveBeenCalledTimes(1);
});

test("the tracker's first send reuses the attempt that was returned", async () => {
	const { field } = fakeField();
	const attempt = vi
		.fn<() => Promise<Result<unknown, ClientError>>>()
		.mockResolvedValue(ok(undefined));
	await reportFirstSave(field, attempt, isShown);
	expect(attempt).toHaveBeenCalledTimes(1);
});

test("a Retry from the tracker makes a new attempt", async () => {
	const { field, settle } = fakeField();
	const attempt = vi
		.fn<() => Promise<Result<unknown, ClientError>>>()
		.mockResolvedValue(err({ code: "Refused", message: "No." }));
	const first = await reportFirstSave(field, attempt, isShown);
	const retry = settle.mock.calls[0]?.[1] as () => void;
	retry();
	expect(attempt).toHaveBeenCalledTimes(2);
	expect(first.isErr()).toBe(true);
});

test("a refused write reaches the tracker as a rejection carrying its message", async () => {
	const { field, settle } = fakeField();
	const attempt = vi
		.fn<() => Promise<Result<unknown, ClientError>>>()
		.mockResolvedValue(err({ code: "Refused", message: "No." }));
	await reportFirstSave(field, attempt, isShown);
	const write = settle.mock.calls[0]?.[0] as Promise<unknown>;
	await expect(write).rejects.toThrow("No.");
});

test("a saved write reaches the tracker as a resolved promise", async () => {
	const { field, settle } = fakeField();
	const attempt = vi
		.fn<() => Promise<Result<unknown, ClientError>>>()
		.mockResolvedValue(ok(undefined));
	await reportFirstSave(field, attempt, isShown);
	const write = settle.mock.calls[0]?.[0] as Promise<unknown>;
	await expect(write).resolves.toBeNull();
});
