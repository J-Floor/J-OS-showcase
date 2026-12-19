import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ActionCtx } from "../_generated/server";

const notifyNow = vi.hoisted(() => vi.fn());
vi.mock("./notify.ts", () => ({ notifyNow }));

import { sendClaimed } from "./alertOnChange.ts";

const PAYLOAD = { headline: "h", detail: "d", consequence: "c", tag: "t" };
const CLAIMS = [
	{ key: "door:1", fingerprint: "check", decision: "changed" },
	{ key: "door:2", fingerprint: "", decision: "resolved" },
	{ key: "door:3", fingerprint: "check", decision: "renag" },
] as const;

const runMutation = vi.fn(() => Promise.resolve(null));
const context = { runMutation } as unknown as ActionCtx;

function releasedKeys() {
	return runMutation.mock.calls.map(
		(call) => (call as unknown as [unknown, { key: string }])[1].key
	);
}

function send() {
	return sendClaimed(context, {
		claims: [...CLAIMS],
		kind: "doorAlert",
		payload: PAYLOAD,
	});
}

describe("sendClaimed", () => {
	beforeEach(() => {
		notifyNow.mockReset();
		runMutation.mockClear();
	});

	it("sends one message for all its claims and keeps them", async () => {
		notifyNow.mockResolvedValue({ delivered: 1, failed: 0 });
		const result = await send();
		expect(result.isOk()).toBe(true);
		expect(notifyNow).toHaveBeenCalledOnce();
		expect(releasedKeys()).toEqual([]);
	});

	it("gives back every fault claim, not the all-clear, when nobody was reached", async () => {
		notifyNow.mockResolvedValue({ delivered: 0, failed: 2 });
		const result = await send();
		expect(result.isOk()).toBe(true);
		expect(releasedKeys()).toEqual(["door:1", "door:3"]);
	});

	it("gives back the other claims when one cannot be given back, and still fails", async () => {
		notifyNow.mockRejectedValue(new Error("down"));
		runMutation.mockRejectedValueOnce(new Error("db down"));
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		const result = await send();
		expect(result._unsafeUnwrapErr()).toEqual({ type: "AlertNotSent" });
		expect(releasedKeys()).toEqual(["door:1", "door:3"]);
		expect(logged).toHaveBeenCalledWith(
			"[alert] door:1 not released: db down"
		);
		logged.mockRestore();
	});

	it("gives the claims back and fails when the send throws", async () => {
		notifyNow.mockRejectedValue(new Error("down"));
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		const result = await send();
		expect(result._unsafeUnwrapErr()).toEqual({ type: "AlertNotSent" });
		expect(releasedKeys()).toEqual(["door:1", "door:3"]);
		expect(logged).toHaveBeenCalledWith(
			"[alert] door:1, door:2, door:3 not sent",
			expect.objectContaining({ message: "down" })
		);
		logged.mockRestore();
	});
});
