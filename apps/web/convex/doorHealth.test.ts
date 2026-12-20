import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";

import { someoneIn } from "../test-stubs/someoneIn.ts";
import { storeLockFault } from "../test-stubs/storeLockFault.ts";

import { api, internal } from "./_generated/api";
import { setDoorProviderForTests } from "./lib/doorProvider.ts";
import { FakeDoorProvider } from "./lib/fakeDoorProvider.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

describe("doorHealth gate", () => {
	it("refuses an entitled member", async () => {
		const backend = convexTest(schema, modules);
		await backend.run(async (context) => {
			await context.db.insert("people", {
				email: "mem@example.com",
				firstName: "Mem",
				lastName: "Ber",
				tier: "member",
				stage: "active",
				stageSince: Date.now(),
			});
		});
		await expect(
			backend
				.withIdentity({ email: "mem@example.com" })
				.action(api.doorHealth.doorHealth, {})
		).toBeRefusedAs("Forbidden");
	});

	it("refuses an unauthenticated caller", async () => {
		const backend = convexTest(schema, modules);
		await expect(
			backend.action(api.doorHealth.doorHealth, {})
		).toBeRefusedAs("NotAuthenticated");
	});

	it("refuses a prospect (not an access tier)", async () => {
		const backend = convexTest(schema, modules);
		await backend.run(async (context) => {
			await context.db.insert("people", {
				email: "pro@example.com",
				firstName: "Pro",
				lastName: "Spect",
				tier: "prospect",
				stage: "unverified",
				stageSince: Date.now(),
			});
		});
		await expect(
			backend
				.withIdentity({ email: "pro@example.com" })
				.action(api.doorHealth.doorHealth, {})
		).toBeRefusedAs("Forbidden");
	});
});

function twoLocks(): FakeDoorProvider {
	return new FakeDoorProvider({
		identities: [],
		locks: [
			{ lockId: "lock-downstairs", name: "Downstairs" },
			{ lockId: "lock-upstairs", name: "Upstairs" },
		],
	});
}

async function healthOf(
	provider: FakeDoorProvider,
	unresponsive: string[] = []
) {
	const backend = convexTest(schema, modules);
	setDoorProviderForTests(provider);
	for (const lockId of unresponsive)
		await storeLockFault(backend, {
			lockId,
			name: lockId,
			fault: { phase: "unresponsive" },
			responding: false,
		});
	const board = await someoneIn("board").signsInTo(backend);
	const first = await board.action(api.doorHealth.doorHealth, {});
	const cached = await board.action(api.doorHealth.doorHealth, {});
	expect(cached).toEqual(first);
	return first;
}

function withBatteries() {
	const provider = twoLocks();
	provider.batteries.set("lock-downstairs", { low: true });
	provider.batteries.set("lock-upstairs", { low: false, percent: 56 });
	return provider;
}

describe("doorHealth caching", () => {
	afterEach(() => {
		setDoorProviderForTests(undefined);
	});

	it("serves a second read from cache within the TTL, without asking the provider again", async () => {
		const backend = convexTest(schema, modules);
		const provider = twoLocks();
		setDoorProviderForTests(provider);
		const board = await someoneIn("board").signsInTo(backend);

		const first = await board.action(api.doorHealth.doorHealth, {});
		const second = await board.action(api.doorHealth.doorHealth, {});

		expect(second).toEqual(first);
		expect(provider.calls.lockStatusReads).toBe(1);
	});

	it("asks the provider again once a reading is over 30 seconds old", async () => {
		vi.useFakeTimers();
		try {
			const backend = convexTest(schema, modules);
			const provider = twoLocks();
			setDoorProviderForTests(provider);
			const board = await someoneIn("board").signsInTo(backend);

			await board.action(api.doorHealth.doorHealth, {});
			vi.advanceTimersByTime(31_000);
			await board.action(api.doorHealth.doorHealth, {});

			expect(provider.calls.lockStatusReads).toBe(2);
		} finally {
			vi.useRealTimers();
		}
	});

	it("lists an unreachable lock as unavailable", async () => {
		const backend = convexTest(schema, modules);
		const provider = twoLocks();
		provider.offline.add("lock-upstairs");
		setDoorProviderForTests(provider);
		const board = await someoneIn("board").signsInTo(backend);

		const health = await board.action(api.doorHealth.doorHealth, {});
		expect(health.configured).toBe(2);
		expect(health.unavailable).toEqual([
			{ lockId: "lock-upstairs", name: "Upstairs", serverState: 1 },
		]);
	});

	it("readDoorHealthCache ignores a reading older than freshSince", async () => {
		const backend = convexTest(schema, modules);
		const locks = [
			{
				lockId: "1",
				name: "Downstairs",
				online: true,
				serverState: 0,
				condition: "online" as const,
			},
			{
				lockId: "2",
				name: "Upstairs",
				online: true,
				serverState: 0,
				condition: "online" as const,
			},
		];
		await backend.run(async (context) => {
			await context.db.insert("doorHealthCache", {
				key: "doors",
				configured: 2,
				unavailable: [],
				locks,
				checkedAt: 1000,
			});
		});
		expect(
			await backend.query(internal.doorHealth.readDoorHealthCache, {
				freshSince: 2000,
			})
		).toBeNull();
		expect(
			await backend.query(internal.doorHealth.readDoorHealthCache, {
				freshSince: 500,
			})
		).toEqual({ configured: 2, unavailable: [], locks });
	});

	it("readDoorHealthCache ignores a row that has no locks list", async () => {
		const backend = convexTest(schema, modules);
		await backend.run(async (context) => {
			await context.db.insert("doorHealthCache", {
				key: "doors",
				configured: 2,
				unavailable: [],
				checkedAt: Date.now(),
			});
		});
		expect(
			await backend.query(internal.doorHealth.readDoorHealthCache, {
				freshSince: 0,
			})
		).toBeNull();
	});

	it("readDoorHealthCache ignores a row cached before locks had a condition", async () => {
		const backend = convexTest(schema, modules);
		await backend.run(async (context) => {
			await context.db.insert("doorHealthCache", {
				key: "doors",
				configured: 1,
				unavailable: [],
				locks: [
					{ lockId: "1", name: "Up", online: true, serverState: 0 },
				],
				checkedAt: Date.now(),
			});
		});
		expect(
			await backend.query(internal.doorHealth.readDoorHealthCache, {
				freshSince: 0,
			})
		).toBeNull();
	});
});

describe("doorHealth conditions", () => {
	afterEach(() => {
		setDoorProviderForTests(undefined);
	});

	it("shows the battery of locks that work, with a neutral tone", async () => {
		const { locks, tone } = await healthOf(withBatteries());
		expect(locks).toMatchObject([
			{ condition: "online", battery: { low: true } },
			{ condition: "online", battery: { low: false, percent: 56 } },
		]);
		expect(tone).toBe("neutral");
	});

	it("leaves out the old battery of an offline lock", async () => {
		const provider = withBatteries();
		provider.offline.add("lock-upstairs");
		const { locks, tone } = await healthOf(provider);
		expect(locks[1].condition).toBe("offline");
		expect(locks[1]).not.toHaveProperty("battery");
		expect(tone).toBe("error");
	});

	it("calls an online lock that does not move unresponsive, without its battery", async () => {
		const health = await healthOf(withBatteries(), ["lock-downstairs"]);
		expect(health.locks[0].condition).toBe("unresponsive");
		expect(health.locks[0]).not.toHaveProperty("battery");
		expect(health.unavailable).toEqual([]);
		expect(health.tone).toBe("error");
	});

	it("calls a lock that is both offline", async () => {
		const provider = withBatteries();
		provider.offline.add("lock-upstairs");
		const { locks } = await healthOf(provider, ["lock-upstairs"]);
		expect(locks[1].condition).toBe("offline");
	});
});
