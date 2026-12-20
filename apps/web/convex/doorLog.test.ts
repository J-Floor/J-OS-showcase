import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { readRecentAttempts } from "./doorLog.ts";
import { CONFIRM_POLL_MS, CONFIRM_WINDOW_MS } from "./lib/doorActuation.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

describe("doorLog.record", () => {
	it("inserts nothing for an empty batch", async () => {
		const backend = convexTest(schema, modules);
		await backend.mutation(internal.doorLog.record, { rows: [] });
		const rows = await backend.run(async (context) =>
			context.db.query("activityLog").collect()
		);
		expect(rows).toHaveLength(0);
	});

	it("stores a row's slot", async () => {
		// The field the per-door unlock debounce indexes on
		// (doorInternal.doorActionContext) must actually reach the table — this
		// mutation is the only insert path for an action-written row, so a
		// handler that forgets to forward `slot` would silently break that
		// debounce in production while every other assertion here still passes.
		const backend = convexTest(schema, modules);
		const personId = await backend.run(async (context) =>
			context.db.insert("people", {
				email: "ada@example.com",
				firstName: "Ada",
				lastName: "Lovelace",
				tier: "member",
				stage: "active",
				stageSince: Date.now(),
			})
		);

		await backend.mutation(internal.doorLog.record, {
			rows: [
				{
					operation: "unlock",
					trigger: "app",
					personId,
					lockNames: ["Downstairs"],
					outcome: "ok",
					slot: "downstairs",
				},
			],
		});

		const rows = await backend.run(async (context) =>
			context.db.query("activityLog").collect()
		);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			kind: "door.unlock",
			slot: "downstairs",
			outcome: "ok",
			personId,
			label: "Downstairs",
		});
		expect(rows[0]?.email).toBeUndefined();
	});

	it("keeps a door row's detail only when it is system text", async () => {
		const backend = convexTest(schema, modules);
		const personId = await backend.run(async (context) =>
			context.db.insert("people", {
				email: "ada@example.com",
				firstName: "Ada",
				lastName: "Lovelace",
				tier: "member",
				stage: "active",
				stageSince: Date.now(),
			})
		);
		function row(
			trigger: "app" | "override",
			outcome: "failed" | "ok",
			detail: string
		) {
			return {
				operation: "unlock" as const,
				trigger,
				personId,
				lockNames: ["Downstairs"],
				outcome,
				detail,
			};
		}
		await backend.mutation(internal.doorLog.record, {
			rows: [
				// Raw provider text: never written.
				row("app", "failed", "the provider said 503"),
				// A board member's reason on an override row: never written.
				row("override", "ok", "let them in for the demo night"),
				// A constant the server wrote: kept.
				row("app", "failed", "offline"),
			],
		});
		const rows = await backend.run(async (context) =>
			context.db.query("activityLog").order("asc").collect()
		);
		expect(rows.map((written) => written.details)).toEqual([
			{ type: "door", trigger: "app", lockNames: ["Downstairs"] },
			{ type: "door", trigger: "override", lockNames: ["Downstairs"] },
			{
				type: "door",
				trigger: "app",
				lockNames: ["Downstairs"],
				detail: "offline",
			},
		]);
		expect(JSON.stringify(rows)).not.toContain("the provider said");
		expect(JSON.stringify(rows)).not.toContain("demo night");
	});
});

async function jobs(backend: TestConvex<typeof schema>) {
	const all = await backend.run(async (context) =>
		context.db.system.query("_scheduled_functions").collect()
	);
	return all.map((job) => ({
		name: job.name,
		args: job.args,
		scheduledTime: job.scheduledTime,
	}));
}

async function rowOf(
	backend: TestConvex<typeof schema>,
	id: Id<"activityLog">
) {
	return backend.run(async (context) => context.db.get(id));
}

async function detailsOf(
	backend: TestConvex<typeof schema>,
	id: Id<"activityLog">
) {
	const row = await rowOf(backend, id);
	return row?.details;
}

async function polls(backend: TestConvex<typeof schema>) {
	const allJobs = await jobs(backend);
	return allJobs.filter((job) => job.name === "doorActions:pollActuation");
}

describe("door attempts", () => {
	const T0 = Date.UTC(2026, 9, 8, 12, 0);
	const ADA = "ada@example.com";
	const BEA = "bea@example.com";

	beforeEach(() => {
		// Accepted attempts schedule polls; fake timers keep them from running
		// after the test.
		vi.useFakeTimers();
		vi.setSystemTime(T0);
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	async function withAda() {
		const backend = convexTest(schema, modules);
		const personId = await backend.run(async (context) =>
			context.db.insert("people", {
				email: ADA,
				firstName: "Ada",
				lastName: "Lovelace",
				tier: "member",
				stage: "active",
				stageSince: T0,
			})
		);
		return { backend, personId };
	}

	function attemptArgs(
		personId: Id<"people">,
		actuation: "accepted" | "actuated" = "accepted"
	) {
		return {
			action: "unlock" as const,
			slot: "downstairs" as const,
			personId,
			lockName: "Downstairs",
			durationMs: 3000,
			positionBefore: "locked" as const,
			actuation,
			requestedAt: T0,
			...(actuation === "actuated" ? { actuatedAt: T0 } : {}),
		};
	}

	const CHAIN = {
		action: "unlock" as const,
		positionBefore: "locked" as const,
	};

	it("recordAttempt writes an accepted attempt and schedules its first poll and its timeout, which counts from the request", async () => {
		const PROVIDER_LAG_MS = 1500;
		const { backend, personId } = await withAda();
		const id = await backend.mutation(internal.doorLog.recordAttempt, {
			...attemptArgs(personId),
			requestedAt: T0 - PROVIDER_LAG_MS,
		});
		const row = await rowOf(backend, id);
		expect(row).toMatchObject({
			at: T0,
			kind: "door.unlock",
			outcome: "ok",
			personId,
			actorId: personId,
			slot: "downstairs",
			label: "Downstairs",
			details: {
				type: "door",
				trigger: "app",
				lockNames: ["Downstairs"],
				durationMs: 3000,
				actuation: "accepted",
				requestedAt: T0 - PROVIDER_LAG_MS,
			},
		});
		expect(row?.email).toBeUndefined();
		expect(row?.details).not.toHaveProperty("actuatedAt");
		expect(await jobs(backend)).toEqual([
			{
				name: "doorActions:pollActuation",
				args: [{ id, ...CHAIN, slot: "downstairs" }],
				scheduledTime: T0 + CONFIRM_POLL_MS,
			},
			{
				name: "doorLog:actuationTimeout",
				args: [{ id, ...CHAIN }],
				scheduledTime: T0 - PROVIDER_LAG_MS + CONFIRM_WINDOW_MS,
			},
		]);
	});

	it("recordAttempt schedules nothing for an attempt the door had already completed", async () => {
		const { backend, personId } = await withAda();
		const id = await backend.mutation(
			internal.doorLog.recordAttempt,
			attemptArgs(personId, "actuated")
		);
		expect(await detailsOf(backend, id)).toMatchObject({
			actuation: "actuated",
			requestedAt: T0,
			actuatedAt: T0,
		});
		expect(await jobs(backend)).toEqual([]);
	});

	it("a reading that shows the reaction marks the attempt actuated and polls no more", async () => {
		const { backend, personId } = await withAda();
		const id = await backend.mutation(
			internal.doorLog.recordAttempt,
			attemptArgs(personId)
		);
		await backend.mutation(internal.doorLog.applyActuationReading, {
			id,
			...CHAIN,
			position: "unlocking",
			at: T0 + CONFIRM_POLL_MS,
		});
		expect(await detailsOf(backend, id)).toMatchObject({
			actuation: "actuated",
			actuatedAt: T0 + CONFIRM_POLL_MS,
		});
		expect(await polls(backend)).toHaveLength(1);
	});

	it("a reading with no reaction keeps the attempt accepted and schedules the next poll", async () => {
		const { backend, personId } = await withAda();
		const id = await backend.mutation(
			internal.doorLog.recordAttempt,
			attemptArgs(personId)
		);
		// A step later than the attempt: convex-test, like Convex, never runs a
		// transaction at or before the last commit's time.
		const readAt = T0 + 1000;
		vi.setSystemTime(readAt);
		await backend.mutation(internal.doorLog.applyActuationReading, {
			id,
			...CHAIN,
			position: "locked",
			at: T0,
		});
		expect(await detailsOf(backend, id)).toMatchObject({
			actuation: "accepted",
		});
		const scheduled = await polls(backend);
		expect(scheduled).toHaveLength(2);
		expect(scheduled[1]).toEqual({
			name: "doorActions:pollActuation",
			args: [{ id, ...CHAIN, slot: "downstairs" }],
			scheduledTime: readAt + CONFIRM_POLL_MS,
		});
	});

	it("the last reading that fits the window schedules no further poll", async () => {
		const { backend, personId } = await withAda();
		const id = await backend.mutation(
			internal.doorLog.recordAttempt,
			attemptArgs(personId)
		);
		await backend.mutation(internal.doorLog.applyActuationReading, {
			id,
			...CHAIN,
			position: "locked",
			at: T0 + CONFIRM_WINDOW_MS - CONFIRM_POLL_MS,
		});
		expect(await polls(backend)).toHaveLength(1);
	});

	it("the timeout marks an attempt the door never reacted to unconfirmed", async () => {
		const { backend, personId } = await withAda();
		const id = await backend.mutation(
			internal.doorLog.recordAttempt,
			attemptArgs(personId)
		);
		await backend.mutation(internal.doorLog.actuationTimeout, {
			id,
			...CHAIN,
		});
		expect(await detailsOf(backend, id)).toMatchObject({
			actuation: "unconfirmed",
		});
	});

	it("a reading after the timeout never moves the attempt", async () => {
		const { backend, personId } = await withAda();
		const id = await backend.mutation(
			internal.doorLog.recordAttempt,
			attemptArgs(personId)
		);
		await backend.mutation(internal.doorLog.actuationTimeout, {
			id,
			...CHAIN,
		});
		await backend.mutation(internal.doorLog.applyActuationReading, {
			id,
			...CHAIN,
			position: "unlocking",
			at: T0 + CONFIRM_WINDOW_MS + CONFIRM_POLL_MS,
		});
		const row = await rowOf(backend, id);
		expect(row?.details).toMatchObject({ actuation: "unconfirmed" });
		expect(row?.details).not.toHaveProperty("actuatedAt");
		expect(await polls(backend)).toHaveLength(1);
	});

	it("the timeout leaves an attempt the door reacted to alone", async () => {
		const { backend, personId } = await withAda();
		const id = await backend.mutation(
			internal.doorLog.recordAttempt,
			attemptArgs(personId)
		);
		await backend.mutation(internal.doorLog.applyActuationReading, {
			id,
			...CHAIN,
			position: "unlocking",
			at: T0 + CONFIRM_POLL_MS,
		});
		await backend.mutation(internal.doorLog.actuationTimeout, {
			id,
			...CHAIN,
		});
		expect(await detailsOf(backend, id)).toMatchObject({
			actuation: "actuated",
			actuatedAt: T0 + CONFIRM_POLL_MS,
		});
	});

	it("a reading for a row with no attempt changes nothing", async () => {
		const { backend, personId } = await withAda();
		const id = await backend.run(async (context) =>
			context.db.insert("activityLog", {
				at: T0,
				kind: "door.unlock",
				module: "door",
				page: "space",
				actor: "person",
				actorId: personId,
				personId,
				label: "Downstairs",
				slot: "downstairs",
				outcome: "ok",
				details: {
					type: "door",
					trigger: "app",
					lockNames: ["Downstairs"],
				},
			})
		);
		await backend.mutation(internal.doorLog.applyActuationReading, {
			id,
			...CHAIN,
			position: "unlocking",
			at: T0,
		});
		expect(await detailsOf(backend, id)).not.toHaveProperty("actuation");
		expect(await jobs(backend)).toEqual([]);
	});

	it("attempt returns the caller's own attempt", async () => {
		const { backend, personId } = await withAda();
		const id = await backend.mutation(
			internal.doorLog.recordAttempt,
			attemptArgs(personId)
		);
		expect(
			await backend
				.withIdentity({ email: ADA })
				.query(api.log.attempt, { id })
		).toEqual({ actuation: "accepted", durationMs: 3000, requestedAt: T0 });
	});

	it("attempt is null for someone else's attempt", async () => {
		const { backend, personId } = await withAda();
		await backend.run(async (context) =>
			context.db.insert("people", {
				email: BEA,
				firstName: "Bea",
				lastName: "B",
				tier: "member",
				stage: "active",
				stageSince: T0,
			})
		);
		const id = await backend.mutation(
			internal.doorLog.recordAttempt,
			attemptArgs(personId)
		);
		expect(
			await backend
				.withIdentity({ email: BEA })
				.query(api.log.attempt, { id })
		).toBeNull();
	});

	// legacy:start old-log-endpoints
	it("attempt is null for a row with no attempt", async () => {
		const { backend, personId } = await withAda();
		const id = await backend.run(async (context) =>
			context.db.insert("doorLog", {
				at: T0,
				operation: "unlock",
				trigger: "app",
				personId,
				email: ADA,
				name: "Ada Lovelace",
				lockNames: ["Downstairs"],
				outcome: "failed",
				slot: "downstairs",
				detail: "offline",
			})
		);
		expect(
			await backend
				.withIdentity({ email: ADA })
				.query(api.doorLog.attempt, { id })
		).toBeNull();
	});
	// legacy:end old-log-endpoints

	it("attempt is null for a signed-in caller who has no person row", async () => {
		const { backend, personId } = await withAda();
		const id = await backend.mutation(
			internal.doorLog.recordAttempt,
			attemptArgs(personId)
		);
		expect(
			await backend
				.withIdentity({ email: "stranger@example.com" })
				.query(api.log.attempt, { id })
		).toBeNull();
	});

	it("attempt is null when signed out", async () => {
		const { backend, personId } = await withAda();
		const id = await backend.mutation(
			internal.doorLog.recordAttempt,
			attemptArgs(personId)
		);
		expect(await backend.query(api.log.attempt, { id })).toBeNull();
	});
});

async function lockRow(backend: TestConvex<typeof schema>) {
	return backend.run((context) => context.db.query("lockFaults").collect());
}

describe("a door's reaction makes its lock responding", () => {
	const T0 = Date.UTC(2026, 9, 8, 12, 0);
	const ADA = "ada@example.com";

	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(T0);
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	async function withAdaAndLock(fault: Doc<"lockFaults">["fault"]) {
		const backend = convexTest(schema, modules);
		const personId = await backend.run(async (context) => {
			await context.db.insert("lockFaults", {
				lockId: "down",
				name: "J Floor City - Downstairs",
				slot: "downstairs",
				fault,
				responding: false,
			});
			return context.db.insert("people", {
				email: ADA,
				firstName: "Ada",
				lastName: "Lovelace",
				tier: "member",
				stage: "active",
				stageSince: T0,
			});
		});
		return { backend, personId };
	}

	it("an attempt written already actuated marks the slot's lock responding, and leaves its fault phase", async () => {
		const { backend, personId } = await withAdaAndLock({
			phase: "offline",
		});
		await backend.mutation(internal.doorLog.recordAttempt, {
			action: "unlock",
			slot: "downstairs",
			personId,
			lockName: "Downstairs",
			durationMs: 3000,
			positionBefore: "locked",
			actuation: "actuated",
			requestedAt: T0,
			actuatedAt: T0,
		});
		expect(await lockRow(backend)).toMatchObject([
			{ responding: true, fault: { phase: "offline" } },
		]);
	});

	it("a reading that shows the door moving marks the attempt's lock responding", async () => {
		const { backend, personId } = await withAdaAndLock({
			phase: "unresponsive",
		});
		const id = await backend.mutation(internal.doorLog.recordAttempt, {
			action: "unlock",
			slot: "downstairs",
			personId,
			lockName: "Downstairs",
			durationMs: 3000,
			positionBefore: "locked",
			actuation: "accepted",
			requestedAt: T0,
		});
		expect(await lockRow(backend)).toMatchObject([{ responding: false }]);
		await backend.mutation(internal.doorLog.applyActuationReading, {
			id,
			action: "unlock",
			positionBefore: "locked",
			position: "unlocking",
			at: T0 + 500,
		});
		expect(await lockRow(backend)).toMatchObject([
			{ responding: true, fault: { phase: "unresponsive" } },
		]);
	});

	it("writes no lock row for a slot that has none", async () => {
		const backend = convexTest(schema, modules);
		const personId = await backend.run((context) =>
			context.db.insert("people", {
				email: ADA,
				firstName: "Ada",
				lastName: "Lovelace",
				tier: "member",
				stage: "active",
				stageSince: T0,
			})
		);
		await backend.mutation(internal.doorLog.recordAttempt, {
			action: "unlock",
			slot: "downstairs",
			personId,
			lockName: "Downstairs",
			durationMs: 3000,
			positionBefore: "locked",
			actuation: "actuated",
			requestedAt: T0,
			actuatedAt: T0,
		});
		expect(await lockRow(backend)).toEqual([]);
	});
});

describe("readRecentAttempts", () => {
	const T0 = Date.UTC(2026, 9, 8, 12, 0);

	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(T0);
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("returns finished and accepted app attempts newest first, across unlock and lock, without refusals", async () => {
		const backend = convexTest(schema, modules);
		const ada = await backend.run(async (context) =>
			context.db.insert("people", {
				email: "ada@example.com",
				firstName: "Ada",
				lastName: "Lovelace",
				tier: "member",
				stage: "active",
				stageSince: T0,
			})
		);
		const bob = await backend.run(async (context) =>
			context.db.insert("people", {
				email: "bob@example.com",
				firstName: "Bob",
				lastName: "Builder",
				tier: "member",
				stage: "active",
				stageSince: T0,
			})
		);

		vi.setSystemTime(T0 + 500);
		await backend.mutation(internal.doorLog.recordAttempt, {
			action: "unlock",
			slot: "downstairs",
			personId: ada,
			lockName: "Downstairs",
			durationMs: 3000,
			positionBefore: "locked",
			actuation: "unconfirmed",
			requestedAt: T0,
		});
		vi.setSystemTime(T0 + 1000);
		await backend.mutation(internal.doorLog.recordAttempt, {
			action: "lock",
			slot: "upstairs",
			personId: bob,
			lockName: "Upstairs",
			durationMs: 3000,
			positionBefore: "unlocked",
			actuation: "actuated",
			requestedAt: T0 + 1000,
			actuatedAt: T0 + 1000,
		});
		vi.setSystemTime(T0 + 2000);
		await backend.mutation(internal.doorLog.record, {
			rows: [
				{
					operation: "unlock",
					trigger: "app",
					personId: ada,
					lockNames: ["Downstairs"],
					outcome: "busy",
					slot: "downstairs",
				},
			],
		});
		vi.setSystemTime(T0 + 3000);
		await backend.mutation(internal.doorLog.recordAttempt, {
			action: "unlock",
			slot: "downstairs",
			personId: bob,
			lockName: "Downstairs",
			durationMs: 3000,
			positionBefore: "locked",
			actuation: "unconfirmed",
			requestedAt: T0 + 3000,
		});

		// A refusal that carries an actuation: only its outcome keeps it out.
		await backend.run((context) =>
			context.db.insert("activityLog", {
				at: T0 + 4000,
				kind: "door.unlock",
				module: "door",
				page: "space",
				actor: "person",
				actorId: bob,
				personId: bob,
				label: "Downstairs",
				slot: "downstairs",
				outcome: "busy",
				details: {
					type: "door",
					trigger: "app",
					lockNames: ["Downstairs"],
					durationMs: 3000,
					actuation: "unconfirmed",
					requestedAt: T0 + 4000,
				},
			})
		);

		const result = await backend.run((context) =>
			readRecentAttempts(context)
		);
		expect(result).toEqual([
			{
				slot: "downstairs",
				actuation: "unconfirmed",
				personId: bob,
				at: T0 + 3000,
			},
			{
				slot: "upstairs",
				actuation: "actuated",
				personId: bob,
				at: T0 + 1000,
			},
			{
				slot: "downstairs",
				actuation: "unconfirmed",
				personId: ada,
				at: T0 + 500,
			},
		]);
	});
});
