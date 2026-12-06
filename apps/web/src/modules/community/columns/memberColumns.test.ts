// @vitest-environment happy-dom
import { errAsync, okAsync, type ResultAsync } from "neverthrow";
import { describe, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { ClientError } from "../../../lib/call.ts";
import type { Triage } from "../actions/triage.ts";

import { applyMove } from "./memberColumns.tsx";

/** A triage double whose only method is the one `applyMove` calls. */
function fakeTriage(
	result: ResultAsync<undefined, ClientError> = okAsync(undefined)
) {
	return { moveMany: vi.fn(() => result) } as unknown as Triage;
}

const ids = ["p1", "p2"] as Id<"people">[];

describe("applyMove", () => {
	it.each([
		[{ kind: "event", event: "KICK_OUT" }, { type: "KICK_OUT" }],
		[{ kind: "event", event: "MARK_LEFT" }, { type: "MARK_LEFT" }],
		[
			{ kind: "role", tier: "admin" },
			{ type: "SET_ROLE", tier: "admin" },
		],
		[
			{ kind: "extendWindow", until: 5 },
			{ type: "EXTEND_WINDOW", until: 5 },
		],
	] as const)(
		"sends %o for every person in one call",
		async (move, event) => {
			const triage = fakeTriage();
			await applyMove(triage, ids, move);
			expect(triage.moveMany).toHaveBeenCalledTimes(1);
			expect(triage.moveMany).toHaveBeenCalledWith(ids, event);
		}
	);

	it("resolves to the failure", async () => {
		const triage = fakeTriage(
			errAsync({ code: "IllegalTransition", message: "Not possible." })
		);
		const result = await applyMove(triage, ids, {
			kind: "event",
			event: "KICK_OUT",
		});
		expect(result.isErr() && result.error.message).toBe("Not possible.");
	});
});
