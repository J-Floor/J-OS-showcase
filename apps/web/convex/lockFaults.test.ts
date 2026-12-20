import { convexTest, type TestConvex } from "convex-test";
import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	vi,
	type MockInstance,
} from "vitest";

import { storeLockFault } from "../test-stubs/storeLockFault.ts";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { LockStatus } from "./lib/doorProvider.ts";
import { setDoorProviderForTests } from "./lib/doorProvider.ts";
import {
	FAKE_SLOT_LOCK_IDS,
	FakeDoorProvider,
} from "./lib/fakeDoorProvider.ts";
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

describe("lockFaults: what a poll stores of the reading", () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(T0);
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("stores what the provider said and when, and keeps both through a failed read", async () => {
		const backend = convexTest(schema, modules);
		await advance(
			backend,
			[{ ...UPSTAIRS, online: false, serverState: 4 }],
			T0
		);
		await advance(backend, null, T0 + MINUTE);
		expect(await stored(backend)).toMatchObject([
			{ online: false, readAt: T0 },
		]);
	});

	it("moves readAt forward with each successful read", async () => {
		const backend = convexTest(schema, modules);
		await advance(backend, [{ ...UPSTAIRS, online: false }], T0);
		await advance(backend, [UPSTAIRS], T0 + MINUTE);
		expect(await stored(backend)).toMatchObject([
			{ online: true, readAt: T0 + MINUTE },
		]);
	});

	it("leaves a row without online or readAt without them after a failed read", async () => {
		const backend = convexTest(schema, modules);
		await storeLockFault(backend, {
			lockId: "up",
			fault: { phase: "healthy" },
		});
		await advance(backend, null, T0 + MINUTE);
		const [row] = await stored(backend);
		expect(row.online).toBeUndefined();
		expect(row.readAt).toBeUndefined();
	});
});

describe("lockFaults: a reaction makes the lock responding, and the next poll agrees", () => {
	const UP = FAKE_SLOT_LOCK_IDS.upstairs;
	let log: MockInstance<typeof console.log>;
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(T0);
		log = vi.spyOn(console, "log").mockImplementation(() => {});
	});
	afterEach(() => {
		setDoorProviderForTests(undefined);
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	/** The board's alerts sent so far, as the door poll logs each one. */
	function alertsSent(): number {
		return log.mock.calls.filter((call) =>
			String(call[0]).startsWith("[notify:doorAlert]")
		).length;
	}

	it("alerts once when the lock stops responding, clears it at once on a reaction, and the next poll sends one all-clear and no more", async () => {
		const backend = convexTest(schema, modules);
		await backend.run((context) =>
			context.db.insert("people", {
				email: "board@example.org",
				firstName: "B",
				lastName: "O",
				tier: "board",
				stage: "active",
				stageSince: T0,
			})
		);
		setDoorProviderForTests(
			new FakeDoorProvider({
				identities: [],
				locks: [{ lockId: UP, name: "Upstairs" }],
			})
		);
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(alertsSent()).toBe(0);

		await seedFailedAttempts(backend, T0 + 1);
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(alertsSent()).toBe(1);
		expect(await fingerprint(backend)).toBe("check");

		const personId = await backend.run((context) =>
			context.db
				.query("people")
				.first()
				.then((person) => person?._id)
		);
		if (personId === undefined) throw new Error("no seeded person");
		vi.setSystemTime(T0 + 2 * MINUTE);
		await backend.mutation(internal.doorLog.recordAttempt, {
			action: "unlock",
			slot: "upstairs",
			personId,
			lockName: "Upstairs",
			durationMs: 3000,
			positionBefore: "locked",
			actuation: "actuated",
			requestedAt: T0 + 2 * MINUTE,
			actuatedAt: T0 + 2 * MINUTE,
		});
		expect(
			await backend.query(internal.lockFaults.unresponsiveLockIds, {})
		).toEqual([]);

		vi.setSystemTime(T0 + 3 * MINUTE);
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(alertsSent()).toBe(2);
		expect(await fingerprint(backend)).toBe("");

		await backend.action(internal.notify.doorPoll.poll, {});
		expect(alertsSent()).toBe(2);
	});

	/** The alert fingerprint stored for the upstairs lock, or undefined. */
	async function fingerprint(backend: Backend) {
		const row = await backend.run((context) =>
			context.db
				.query("opsAlerts")
				.withIndex("by_key", (range) =>
					range.eq("key", doorAlertKey(UP))
				)
				.unique()
		);
		return row?.fingerprint;
	}
});

async function conditionOf(backend: Backend, slot: "downstairs" | "upstairs") {
	const evidence = await backend.query(
		internal.doorInternal.offlineEvidence,
		{ slot }
	);
	return evidence.condition;
}

describe("the stored condition of a door's lock", () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(T0);
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("is working for a door with no stored row", async () => {
		const backend = convexTest(schema, modules);
		expect(await conditionOf(backend, "upstairs")).toBe("working");
	});

	it("reads the row of that door, by its slot", async () => {
		const backend = convexTest(schema, modules);
		await storeLockFault(backend, {
			lockId: "down",
			slot: "downstairs",
			online: false,
		});
		await storeLockFault(backend, {
			lockId: "up",
			slot: "upstairs",
			responding: false,
		});
		expect(await conditionOf(backend, "downstairs")).toBe("offline");
		expect(await conditionOf(backend, "upstairs")).toBe("notResponding");
	});

	it("ignores a row that has no slot", async () => {
		const backend = convexTest(schema, modules);
		await storeLockFault(backend, {
			lockId: "spare",
			online: false,
		});
		expect(await conditionOf(backend, "upstairs")).toBe("working");
	});

	it("is working for a battery-dead lock that is online and responds", async () => {
		const backend = convexTest(schema, modules);
		await storeLockFault(backend, {
			slot: "upstairs",
			fault: { phase: "batteryDead" },
			online: true,
		});
		expect(await conditionOf(backend, "upstairs")).toBe("working");
	});
});
