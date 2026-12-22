/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { storeLockFault } from "../test-stubs/storeLockFault.ts";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

/** A door activity row as the door writers store it: kind, slot and outcome
 *  at the top, the door details under `details`. Upstairs unless told otherwise. */
function doorRow(
	personId: Id<"people">,
	row: {
		at: number;
		kind: "door.grant" | "door.revoke" | "door.unlock" | "door.lock";
		outcome: "ok" | "failed" | "busy";
		slot?: "downstairs" | "upstairs";
		durationMs?: number;
		trigger?: "app" | "resend";
		detail?: string;
	}
) {
	return {
		at: row.at,
		kind: row.kind,
		module: "door" as const,
		page: "space" as const,
		actor: "person" as const,
		actorId: personId,
		personId,
		label: "Upstairs",
		outcome: row.outcome,
		...(row.slot !== undefined && { slot: row.slot }),
		details: {
			type: "door" as const,
			trigger: row.trigger ?? ("app" as const),
			lockNames: ["Upstairs"],
			...(row.durationMs !== undefined && { durationMs: row.durationMs }),
			...(row.detail !== undefined && { detail: row.detail }),
		},
	};
}

describe("doorInternal.doorActionContext", () => {
	const EMAIL = "board@example.com";

	async function seed(
		backend: ReturnType<typeof convexTest>,
		fields: Record<string, unknown>
	) {
		return backend.run(async (context) =>
			context.db.insert("people", {
				email: EMAIL,
				firstName: "Bo",
				lastName: "Ard",
				tier: "board",
				stage: "active",
				stageSince: Date.now(),
				...fields,
			})
		);
	}

	it("returns the caller for an active board member", async () => {
		const backend = convexTest(schema, modules);
		const personId = await seed(backend, {});
		expect(
			await backend
				.withIdentity({ email: EMAIL })
				.query(internal.doorInternal.doorActionContext, {
					lock: "downstairs",
					action: "unlock",
				})
		).toEqual({
			email: EMAIL,
			personId,
			lastSameActionUntil: undefined,
		});
	});

	it("admits admin like board", async () => {
		const backend = convexTest(schema, modules);
		await seed(backend, { tier: "admin" });
		expect(
			await backend
				.withIdentity({ email: EMAIL })
				.query(internal.doorInternal.doorActionContext, {
					lock: "downstairs",
					action: "unlock",
				})
		).not.toBeNull();
	});

	it.each(["member", "core", "guest"] as const)(
		"returns the caller for an active %s — app unlock is for everyone the door is open for",
		async (tier) => {
			const backend = convexTest(schema, modules);
			const personId = await seed(backend, { tier });
			expect(
				await backend
					.withIdentity({ email: EMAIL })
					.query(internal.doorInternal.doorActionContext, {
						lock: "downstairs",
						action: "unlock",
					})
			).toEqual({
				email: EMAIL,
				personId,
				lastSameActionUntil: undefined,
			});
		}
	);

	it("admits a guest inside their access window", async () => {
		const backend = convexTest(schema, modules);
		await seed(backend, {
			tier: "guest",
			accessFrom: Date.now() - 86_400_000,
			accessUntil: Date.now() + 86_400_000,
		});
		expect(
			await backend
				.withIdentity({ email: EMAIL })
				.query(internal.doorInternal.doorActionContext, {
					lock: "downstairs",
					action: "unlock",
				})
		).not.toBeNull();
	});

	it("refuses a guest whose access window has closed", async () => {
		const backend = convexTest(schema, modules);
		await seed(backend, {
			tier: "guest",
			stage: "expired",
			accessUntil: Date.now() - 1000,
		});
		expect(
			await backend
				.withIdentity({ email: EMAIL })
				.query(internal.doorInternal.doorActionContext, {
					lock: "downstairs",
					action: "unlock",
				})
		).toBeNull();
	});

	it("refuses a member the door is forced shut for", async () => {
		const backend = convexTest(schema, modules);
		await seed(backend, {
			tier: "member",
			door: { override: "force_off", reason: "test" },
		});
		expect(
			await backend
				.withIdentity({ email: EMAIL })
				.query(internal.doorInternal.doorActionContext, {
					lock: "downstairs",
					action: "unlock",
				})
		).toBeNull();
	});

	it("refuses a prospect (not a tier the door is open for)", async () => {
		const backend = convexTest(schema, modules);
		await seed(backend, { tier: "prospect", stage: "verified" });
		expect(
			await backend
				.withIdentity({ email: EMAIL })
				.query(internal.doorInternal.doorActionContext, {
					lock: "downstairs",
					action: "unlock",
				})
		).toBeNull();
	});

	it("refuses a board member the door is forced shut for", async () => {
		const backend = convexTest(schema, modules);
		await seed(backend, {
			door: { override: "force_off", reason: "test" },
		});
		expect(
			await backend
				.withIdentity({ email: EMAIL })
				.query(internal.doorInternal.doorActionContext, {
					lock: "downstairs",
					action: "unlock",
				})
		).toBeNull();
	});

	it("refuses an unauthenticated caller", async () => {
		const backend = convexTest(schema, modules);
		await seed(backend, {});
		expect(
			await backend.query(internal.doorInternal.doorActionContext, {
				lock: "downstairs",
				action: "unlock",
			})
		).toBeNull();
	});

	it("reports the latest SUCCESSFUL unlock of THIS door only", async () => {
		const backend = convexTest(schema, modules);
		const personId = await seed(backend, {});
		await backend.run(async (context) => {
			// The successful unlock this test proves is picked up.
			await context.db.insert(
				"activityLog",
				doorRow(personId, {
					at: 1_000,
					kind: "door.unlock",
					outcome: "ok",
					slot: "upstairs",
					durationMs: 3_000,
				})
			);
			// A FAILED unlock of the same door — still carries `slot` (every
			// unlock row does), so this row proves the `outcome: "ok"` filter
			// still matters, not just the `slot` filter.
			await context.db.insert(
				"activityLog",
				doorRow(personId, {
					at: 2_000,
					kind: "door.unlock",
					outcome: "failed",
					slot: "upstairs",
					detail: "offline",
				})
			);
			// A same-person, ok-outcome GRANT row — never carries `slot`. Proves
			// the lookup can't be satisfied by a non-unlock row.
			await context.db.insert(
				"activityLog",
				doorRow(personId, {
					at: 3_000,
					kind: "door.grant",
					outcome: "ok",
					trigger: "resend",
				})
			);
		});
		const who = await backend
			.withIdentity({ email: EMAIL })
			.query(internal.doorInternal.doorActionContext, {
				lock: "upstairs",
				action: "unlock",
			});
		expect(who?.lastSameActionUntil).toBe(4_000);
	});

	it("blocks nothing after an ok row without a durationMs", async () => {
		const backend = convexTest(schema, modules);
		const personId = await seed(backend, {});
		await backend.run(async (context) => {
			await context.db.insert(
				"activityLog",
				doorRow(personId, {
					at: 1_000,
					kind: "door.unlock",
					outcome: "ok",
					slot: "upstairs",
				})
			);
		});
		const who = await backend
			.withIdentity({ email: EMAIL })
			.query(internal.doorInternal.doorActionContext, {
				lock: "upstairs",
				action: "unlock",
			});
		expect(who?.lastSameActionUntil).toBe(1_000);
	});

	it("ignores a granted OK row with no slot", async () => {
		// A non-unlock row can never satisfy the debounce lookup, because only
		// `door.unlock` / `door.lock` rows carry `slot` — this is what makes
		// the kind match implied by a match instead of checked.
		const backend = convexTest(schema, modules);
		const personId = await seed(backend, {});
		await backend.run(async (context) => {
			await context.db.insert(
				"activityLog",
				doorRow(personId, {
					at: 1_000,
					kind: "door.grant",
					outcome: "ok",
					trigger: "resend",
				})
			);
		});
		const who = await backend
			.withIdentity({ email: EMAIL })
			.query(internal.doorInternal.doorActionContext, {
				lock: "upstairs",
				action: "unlock",
			});
		expect(who?.lastSameActionUntil).toBeUndefined();
	});

	it("ignores a successful unlock of the OTHER door", async () => {
		const backend = convexTest(schema, modules);
		const personId = await seed(backend, {});
		await backend.run(async (context) => {
			await context.db.insert(
				"activityLog",
				doorRow(personId, {
					at: 5_000,
					kind: "door.unlock",
					outcome: "ok",
					slot: "downstairs",
				})
			);
		});
		const who = await backend
			.withIdentity({ email: EMAIL })
			.query(internal.doorInternal.doorActionContext, {
				lock: "upstairs",
				action: "unlock",
			});
		expect(who?.lastSameActionUntil).toBeUndefined();
	});

	it("counts the newest ok row of this door only when its action matches", async () => {
		// Unlock at 1_000, then lock at 2_000, both upstairs and ok. The newest
		// row is the lock: it is a repeat for a lock request, and NOT for an
		// unlock — even though an older ok unlock row exists.
		const backend = convexTest(schema, modules);
		const personId = await seed(backend, {});
		const base = {
			outcome: "ok" as const,
			slot: "upstairs" as const,
			durationMs: 3_000,
		};
		await backend.run(async (context) => {
			await context.db.insert(
				"activityLog",
				doorRow(personId, { ...base, at: 1_000, kind: "door.unlock" })
			);
			await context.db.insert(
				"activityLog",
				doorRow(personId, { ...base, at: 2_000, kind: "door.lock" })
			);
		});
		const as = backend.withIdentity({ email: EMAIL });
		const forLock = await as.query(
			internal.doorInternal.doorActionContext,
			{
				lock: "upstairs",
				action: "lock",
			}
		);
		expect(forLock?.lastSameActionUntil).toBe(5_000);
		const forUnlock = await as.query(
			internal.doorInternal.doorActionContext,
			{ lock: "upstairs", action: "unlock" }
		);
		expect(forUnlock?.lastSameActionUntil).toBeUndefined();
	});
});

describe("doorInternal.canSeeDoorPosition", () => {
	const EMAIL = "board@example.com";

	async function seed(
		backend: ReturnType<typeof convexTest>,
		fields: Record<string, unknown>
	) {
		await backend.run(async (context) =>
			context.db.insert("people", {
				email: EMAIL,
				firstName: "Bo",
				lastName: "Ard",
				tier: "board",
				stage: "active",
				stageSince: Date.now(),
				...fields,
			})
		);
	}

	it("is true for someone the door opens for", async () => {
		const backend = convexTest(schema, modules);
		await seed(backend, {});
		expect(
			await backend
				.withIdentity({ email: EMAIL })
				.query(internal.doorInternal.canSeeDoorPosition, {})
		).toBe(true);
	});

	it("is false when unauthenticated", async () => {
		const backend = convexTest(schema, modules);
		await seed(backend, {});
		expect(
			await backend.query(internal.doorInternal.canSeeDoorPosition, {})
		).toBe(false);
	});

	it("is false for someone the board has shut out", async () => {
		const backend = convexTest(schema, modules);
		await seed(backend, {
			tier: "member",
			door: { override: "force_off", reason: "under review" },
		});
		expect(
			await backend
				.withIdentity({ email: EMAIL })
				.query(internal.doorInternal.canSeeDoorPosition, {})
		).toBe(false);
	});
});

describe("doorInternal door position cache", () => {
	it("misses when stale, hits when fresh", async () => {
		const backend = convexTest(schema, modules);
		await backend.mutation(internal.doorInternal.writeDoorPositionCache, {
			slot: "upstairs",
			position: "locked",
			checkedAt: 1_000,
		});
		expect(
			await backend.query(internal.doorInternal.readDoorPositionCache, {
				slot: "upstairs",
				freshSince: 1_000,
			})
		).toBe("locked");
		expect(
			await backend.query(internal.doorInternal.readDoorPositionCache, {
				slot: "upstairs",
				freshSince: 1_001,
			})
		).toBeNull();
		expect(
			await backend.query(internal.doorInternal.readDoorPositionCache, {
				slot: "downstairs",
				freshSince: 0,
			})
		).toBeNull();
	});

	it("serves an unknown position that the provider itself reported", async () => {
		const backend = convexTest(schema, modules);
		await backend.mutation(internal.doorInternal.clearDoorPositionCache, {
			slot: "upstairs",
		});
		await backend.mutation(internal.doorInternal.writeDoorPositionCache, {
			slot: "upstairs",
			position: "unknown",
			checkedAt: 1_000,
		});
		expect(
			await backend.query(internal.doorInternal.readDoorPositionCache, {
				slot: "upstairs",
				freshSince: 0,
			})
		).toBe("unknown");
	});

	it("does not serve the marker an accepted action leaves, but keeps its check", async () => {
		const backend = convexTest(schema, modules);
		await backend.mutation(internal.doorInternal.writeDoorPositionCache, {
			slot: "upstairs",
			position: "locked",
			checkedAt: 1_000,
		});
		await backend.mutation(internal.doorInternal.clearDoorPositionCache, {
			slot: "upstairs",
		});
		expect(
			await backend.query(internal.doorInternal.readDoorPositionCache, {
				slot: "upstairs",
				freshSince: 0,
			})
		).toBeNull();
		expect(
			await backend.query(internal.doorInternal.offlineEvidence, {
				slot: "upstairs",
			})
		).toMatchObject({
			lastPosition: { position: "unknown" },
		});
	});

	it("an accepted action leaves its marker on a door that was never checked", async () => {
		const backend = convexTest(schema, modules);
		await backend.mutation(internal.doorInternal.clearDoorPositionCache, {
			slot: "upstairs",
		});
		const evidence = await backend.query(
			internal.doorInternal.offlineEvidence,
			{ slot: "upstairs" }
		);
		expect(evidence.lastPosition?.position).toBe("unknown");
	});

	it("an accepted action forgets the door's stored read failure", async () => {
		const backend = convexTest(schema, modules);
		await backend.mutation(internal.doorInternal.recordReadFailure, {
			slot: "upstairs",
			failedAt: 2_000,
		});
		const sinceBefore = { slot: "upstairs" as const, newerThan: 1_000 };
		expect(
			await backend.query(
				internal.doorInternal.recentReadFailure,
				sinceBefore
			)
		).toBe(2_000);
		await backend.mutation(internal.doorInternal.clearDoorPositionCache, {
			slot: "upstairs",
		});
		expect(
			await backend.query(
				internal.doorInternal.recentReadFailure,
				sinceBefore
			)
		).toBeNull();
	});

	it("offlineEvidence gives the stored condition, the poll's read time and the newest cached position in one read", async () => {
		const backend = convexTest(schema, modules);
		await storeLockFault(backend, {
			slot: "upstairs",
			fault: { phase: "offline" },
			online: false,
			readAt: 5_000,
		});
		await backend.mutation(internal.doorInternal.writeDoorPositionCache, {
			slot: "upstairs",
			position: "unknown",
			checkedAt: 6_000,
		});
		expect(
			await backend.query(internal.doorInternal.offlineEvidence, {
				slot: "upstairs",
			})
		).toEqual({
			condition: "offline",
			readAt: 5_000,
			lastPosition: { position: "unknown", checkedAt: 6_000 },
		});
	});

	it("offlineEvidence of a door with no stored row or cache is working, unread, and never checked", async () => {
		const backend = convexTest(schema, modules);
		expect(
			await backend.query(internal.doorInternal.offlineEvidence, {
				slot: "downstairs",
			})
		).toEqual({
			condition: "working",
			readAt: undefined,
			lastPosition: null,
		});
	});

	it("keeps one row per slot on upsert", async () => {
		const backend = convexTest(schema, modules);
		await backend.mutation(internal.doorInternal.writeDoorPositionCache, {
			slot: "upstairs",
			position: "locked",
			checkedAt: 1_000,
		});
		await backend.mutation(internal.doorInternal.writeDoorPositionCache, {
			slot: "upstairs",
			position: "unlocked",
			checkedAt: 2_000,
		});
		const rows = await backend.run(async (context) =>
			context.db.query("doorPositionCache").collect()
		);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			slot: "upstairs",
			position: "unlocked",
			checkedAt: 2_000,
		});
	});
});

describe("doorInternal login lookup", () => {
	it("finds the caller by their login, not their email", async () => {
		const backend = convexTest(schema, modules);
		await backend.run((context) =>
			context.db.insert("people", {
				email: "board@example.com",
				firstName: "Bo",
				lastName: "Ard",
				tier: "board",
				stage: "active",
				stageSince: Date.now(),
				authUserId: "login-board",
			})
		);
		const asCaller = backend.withIdentity({
			subject: "login-board",
			email: "old@example.com",
		});
		expect(
			await asCaller.query(internal.doorInternal.canSeeDoorPosition, {})
		).toBe(true);
		expect(
			await asCaller.query(internal.doorInternal.doorActionContext, {
				lock: "downstairs",
				action: "unlock",
			})
		).toMatchObject({ email: "board@example.com" });
		const stranger = backend.withIdentity({
			subject: "login-other",
			email: "board@example.com",
		});
		expect(
			await stranger.query(internal.doorInternal.canSeeDoorPosition, {})
		).toBe(false);
	});
});
