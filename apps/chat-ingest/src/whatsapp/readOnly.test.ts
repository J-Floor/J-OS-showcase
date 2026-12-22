import { describe, expect, it, vi } from "vitest";

import { describeGroups, readOnly } from "./readOnly.ts";

describe("readOnly", () => {
	it("exposes only the event emitter, the groups and end, none of the send paths", async () => {
		const socket = {
			ev: { on: vi.fn() },
			end: vi.fn(),
			groupFetchAllParticipating: () =>
				Promise.resolve({
					"group@example.com": {
						id: "group@example.com",
						subject: "Test group",
						size: 3,
					},
				}),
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
		).toEqual(["end", "ev", "groups"]);
		expect(facade).not.toHaveProperty("sendMessage");
		expect(describeGroups(await facade.groups())).toEqual([
			"group@example.com | Test group | 3 people",
		]);
	});
});
