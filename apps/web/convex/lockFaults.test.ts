import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { LockStatus } from "./lib/doorProvider.ts";
import { BATTERY_CLEAR_MS } from "./lib/lockFault.ts";
import { doorAlertKey } from "./opsAlerts.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");
const T0 = Date.UTC(2026, 9, 8, 12, 0);
const MINUTE = 60_000;

const UPSTAIRS: LockStatus = {
	lockId: "up",
	name: "Upstairs",
	online: true,
	serverState: 0,
	slot: "upstairs",
	battery: { low: false, percent: 91 },
};

type Backend = TestConvex<typeof schema>;

function advance(backend: Backend, locks: LockStatus[] | null, at: number) {
	return backend.mutation(internal.lockFaults.advance, { locks, at });
}

function stored(backend: Backend) {
	return backend.run((context) => context.db.query("lockFaults").collect());
}

/** Three upstairs attempts from two people that never moved the door. */
async function seedFailedAttempts(backend: Backend, at: number) {
	const people = await backend.run(async (context) => {
		const ids: Id<"people">[] = [];
		for (const email of ["a@example.com", "b@example.com"])
			ids.push(
				await context.db.insert("people", {
					email,
					firstName: "A",
					lastName: "B",
					tier: "member",
					stage: "active",
					stageSince: T0,
				})
			);
		return ids;
	});
	for (const offset of [0, 1, 2]) {
		vi.setSystemTime(at + offset);
		await backend.mutation(internal.doorLog.recordAttempt, {
			action: "unlock",
			slot: "upstairs",
			personId: people[offset % 2],
			lockName: "Upstairs",
			durationMs: 3000,
			positionBefore: "locked",
			actuation: "unconfirmed",
			requestedAt: at + offset,
		});
	}
}

describe("lockFaults.advance", () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(T0);
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("stores one row per lock and reports the step it took", async () => {
		const backend = convexTest(schema, modules);
		expect(await advance(backend, [UPSTAIRS], T0)).toEqual([
			{
				lockId: "up",
				name: "Upstairs",
				before: "healthy",
				after: "healthy",
			},
		]);
		expect(
			await advance(
				backend,
				[{ ...UPSTAIRS, online: false, serverState: 4 }],
				T0 + MINUTE
			)
		).toEqual([
			{
				lockId: "up",
				name: "Upstairs",
				before: "healthy",
				after: "offline",
			},
		]);
		expect(await stored(backend)).toMatchObject([
			{ lockId: "up", slot: "upstairs", fault: { phase: "offline" } },
		]);
	});

	it("marks a lock whose attempts never move it, also when the read failed", async () => {
		const backend = convexTest(schema, modules);
		await advance(backend, [UPSTAIRS], T0);
		await seedFailedAttempts(backend, T0 + 1);
		const [change] = await advance(backend, null, T0 + MINUTE);
		expect(change.after).toBe("unresponsive");
		expect(
			await backend.query(internal.lockFaults.unresponsiveLockIds, {})
		).toEqual(["up"]);
	});

	it("never counts a lock the app does not manage as unresponsive", async () => {
		const backend = convexTest(schema, modules);
		await seedFailedAttempts(backend, T0 + 1);
		const unmanaged: LockStatus = {
			lockId: UPSTAIRS.lockId,
			name: UPSTAIRS.name,
			online: UPSTAIRS.online,
			serverState: UPSTAIRS.serverState,
			battery: { low: false },
		};
		const [change] = await advance(backend, [unmanaged], T0 + MINUTE);
		expect(change.after).toBe("healthy");
	});

	it("ignores failed attempts from before a battery change, not later ones", async () => {
		const backend = convexTest(schema, modules);
		await seedFailedAttempts(backend, T0 + 1);
		const low = { ...UPSTAIRS, battery: { low: true } };
		const start = T0 + MINUTE;
		const cleared = start + MINUTE + BATTERY_CLEAR_MS;
		const phases = [];
		for (const [lock, at] of [
			[low, start],
			[UPSTAIRS, start + MINUTE],
			[UPSTAIRS, cleared],
			[UPSTAIRS, cleared + MINUTE],
		] as const) {
			const [change] = await advance(backend, [lock], at);
			phases.push(change.after);
		}
		expect(phases).toEqual([
			"batteryDead",
			"batteryDead",
			"healthy",
			"healthy",
		]);
		expect(
			await backend.query(internal.lockFaults.unresponsiveLockIds, {})
		).toEqual([]);

		await seedFailedAttempts(backend, cleared + 2 * MINUTE);
		const [later] = await advance(
			backend,
			[UPSTAIRS],
			cleared + 3 * MINUTE
		);
		expect(later.after).toBe("unresponsive");
	});

	it("forgets a lock that is no longer configured, with its alert", async () => {
		const backend = convexTest(schema, modules);
		const other = { ...UPSTAIRS, lockId: "other", name: "Other" };
		await advance(backend, [UPSTAIRS, other], T0);
		for (const lockId of ["up", "other"])
			await backend.mutation(internal.opsAlerts.claim, {
				key: doorAlertKey(lockId),
				fingerprint: "check",
			});
		const changes = await advance(backend, [other], T0 + MINUTE);
		expect(changes.map((change) => change.lockId)).toEqual(["other"]);
		const rows = await stored(backend);
		expect(rows.map((row) => row.lockId)).toEqual(["other"]);
		const alerts = await backend.run((context) =>
			context.db.query("opsAlerts").collect()
		);
		expect(alerts.map((row) => row.key)).toEqual([doorAlertKey("other")]);
	});
});
