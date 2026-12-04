import { describe, expect, it, vi } from "vitest";

import { readOnly } from "./readOnly.ts";

describe("readOnly", () => {
	it("exposes only the event emitter and end, none of the send paths", () => {
		const socket = {
			ev: { on: vi.fn() },
			end: vi.fn(),
			sendMessage: vi.fn(),
			readMessages: vi.fn(),
			sendPresenceUpdate: vi.fn(),
			sendReceipt: vi.fn(),
		};
		const facade = readOnly(socket);
		expect(
			Object.keys(facade).toSorted((left, right) =>
				left.localeCompare(right)
			)
		).toEqual(["end", "ev"]);
		expect(facade).not.toHaveProperty("sendMessage");
	});
});
