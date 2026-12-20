import { convexTest, type TestConvex } from "convex-test";
import { errAsync } from "neverthrow";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type SignedIn, someoneIn } from "../test-stubs/someoneIn.ts";
import { storeLockFault } from "../test-stubs/storeLockFault.ts";

import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { CONFIRM_POLL_MS, CONFIRM_WINDOW_MS } from "./lib/doorActuation.ts";
import { mintPresenceToken } from "./lib/doorPresence.ts";
import { setDoorProviderForTests } from "./lib/doorProvider.ts";
import type { DoorError } from "./lib/errors/door.ts";
import {
	FAKE_ACTION_DURATION_MS,
	FAKE_SLOT_LOCK_IDS,
	FakeDoorProvider,
} from "./lib/fakeDoorProvider.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

/** The `data` a rejected call carries, as JSON; empty when it did not reject. */
async function thrownData(run: Promise<unknown>): Promise<string> {
	try {
		await run;
	} catch (error) {
		return JSON.stringify((error as { data?: unknown }).data);
	}
	return "";
}

/** Words, not a number alone: the digits of a timestamp can hold any number. */
const PROVIDER_WORDS = "the provider said 503";
const PROVIDER_FAILED: DoorError = {
	type: "DoorProviderFailed",
	detail: PROVIDER_WORDS,
};
const READ_FAILED: DoorError = {
	type: "DoorProviderFailed",
	detail: "read failed",
};
const EMAIL = "ada@example.com";

/** A stored lock the 10-minute poll read offline at `readAt`. */
function offlineLock(readAt = Date.now()) {
	return {
		slot: "upstairs" as const,
		fault: { phase: "offline" as const },
		online: false,
		readAt,
	};
}
// The fake's lock id per slot — `actuate(slot)` resolves to these, so the
// fake's lock set must use them.
const UP = FAKE_SLOT_LOCK_IDS.upstairs;
const DN = FAKE_SLOT_LOCK_IDS.downstairs;
const ANY_ID: unknown = expect.any(String);

function fake(isOnline = true) {
	const provider = new FakeDoorProvider({
		identities: [],
		locks: [
			{ lockId: DN, name: "J Floor City - Downstairs" },
			{ lockId: UP, name: "J Floor City - Upstairs" },
		],
	});
	if (!isOnline) for (const id of [DN, UP]) provider.offline.add(id);
	return provider;
}

/**
 * The door activity rows, flattened to the fields the assertions below name:
 * the kind's operation, the row's slot, outcome and people, and its door
 * details. The details are the whole of a door row's content, so nothing
 * here is a field the log does not hold.
 */
function doorView(row: Doc<"activityLog">): Record<string, unknown> {
	return {
		_id: row._id,
		at: row.at,
		kind: row.kind,
		operation: row.kind.slice("door.".length),
		personId: row.personId,
		actorId: row.actorId,
		slot: row.slot,
		outcome: row.outcome,
		label: row.label,
		...(row.details.type === "door" && row.details),
	};
}

async function logRows(backend: TestConvex<typeof schema>) {
	const rows = await backend.run(async (context) =>
		context.db.query("activityLog").collect()
	);
	return rows.map((row) => doorView(row));
}

/** Runs the scheduled work due in the next `ms`, one `CONFIRM_POLL_MS`
 *  step at a time, the way test-stubs/runAndCollectLogs.ts drains jobs.
 *  Never `vi.runAllTimers()`: each poll schedules the next only once its
 *  mutation commits, so it would fire the timeout first. */
async function runPolls(backend: TestConvex<typeof schema>, ms: number) {
	for (let elapsed = 0; elapsed < ms; elapsed += CONFIRM_POLL_MS) {
		vi.advanceTimersByTime(CONFIRM_POLL_MS);
		await backend.finishInProgressScheduledFunctions();
	}
}

async function scheduledJobs(backend: TestConvex<typeof schema>) {
	return backend.run(async (context) =>
		context.db.system.query("_scheduled_functions").collect()
	);
}

async function firstLogRow(backend: TestConvex<typeof schema>) {
	const rows = await logRows(backend);
	return rows[0];
}

async function seedOkRow(
	backend: TestConvex<typeof schema>,
	person: Id<"people">,
	extra: { at: number; durationMs?: number }
) {
	await backend.run(async (context) => {
		await context.db.insert("activityLog", {
			at: extra.at,
			kind: "door.unlock",
			module: "door",
			page: "space",
			actor: "person",
			actorId: person,
			personId: person,
			label: "J Floor City - Downstairs",
			slot: "downstairs",
			outcome: "ok",
			details: {
				type: "door",
				trigger: "app",
				lockNames: ["J Floor City - Downstairs"],
				...(extra.durationMs !== undefined && {
					durationMs: extra.durationMs,
				}),
			},
		});
	});
}

/** Signs the board member in and lets the clock catch up with the commit
 *  that links them to their login, so an unlock lands at `Date.now()`. */
async function signIn(board: SignedIn) {
	await board.query(api.people.getCurrentRole, {});
	vi.advanceTimersByTime(1);
}

describe("unlockDoor", () => {
	const SECRET = "presence-secret";

	beforeEach(() => {
		// Every ok action schedules its attempt's polls; fake timers keep them
		// from running after the test unless a test drives them.
		vi.useFakeTimers();
		vi.stubEnv("DOOR_PRESENCE_SECRET", SECRET);
	});

	afterEach(() => {
		setDoorProviderForTests(undefined);
		vi.unstubAllEnvs();
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it("opens the door and logs it", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const provider = fake();
		setDoorProviderForTests(provider);
		const requestedAt = Date.now();
		const presence = await mintPresenceToken(SECRET, requestedAt);
		const outcome = await board.action(api.doorActions.unlockDoor, {
			lock: "downstairs",
			presence,
		});
		expect(provider.calls.actuations).toEqual([["downstairs", "unlock"]]);
		const rows = await logRows(backend);
		expect(rows).toHaveLength(1);
		expect(outcome).toEqual({ status: "ok", attemptId: rows[0]._id });
		expect(rows[0]).toMatchObject({
			kind: "door.unlock",
			trigger: "app",
			outcome: "ok",
			slot: "downstairs",
			lockNames: ["J Floor City - Downstairs"],
			durationMs: FAKE_ACTION_DURATION_MS,
			actuation: "accepted",
			requestedAt,
		});
		// An ok row's `detail` is prose-only and unset — the door is now
		// identified by the structured `slot` field, not by reusing `detail`.
		expect(rows[0]).not.toHaveProperty("detail");
	});

	it.each(["member", "core", "guest"] as const)(
		"opens the door for an active %s — app unlock is for everyone the door is open for",
		async (tier) => {
			const backend = convexTest(schema, modules);
			const caller = await someoneIn(tier).signsInTo(backend);
			const provider = fake();
			setDoorProviderForTests(provider);
			const presence = await mintPresenceToken(SECRET, Date.now());
			expect(
				await caller.action(api.doorActions.unlockDoor, {
					lock: "downstairs",
					presence,
				})
			).toEqual({ status: "ok", attemptId: ANY_ID });
			expect(provider.calls.actuations).toEqual([
				["downstairs", "unlock"],
			]);
		}
	);

	it("refuses a member the board has shut out (force_off) without actuating", async () => {
		const backend = convexTest(schema, modules);
		const member = await someoneIn("member", {
			door: { override: "force_off", reason: "under review" },
		}).signsInTo(backend);
		const provider = fake();
		setDoorProviderForTests(provider);
		const presence = await mintPresenceToken(SECRET, Date.now());
		await expect(
			member.action(api.doorActions.unlockDoor, {
				lock: "upstairs",
				presence,
			})
		).toBeRefusedAs("DoorNotAvailable");
		expect(provider.calls.actuations).toEqual([]);
	});

	it("refuses a guest whose access has expired without actuating", async () => {
		const backend = convexTest(schema, modules);
		const guest = await someoneIn("guest", {
			stage: "expired",
			accessUntil: Date.now() - 1000,
		}).signsInTo(backend);
		const provider = fake();
		setDoorProviderForTests(provider);
		const presence = await mintPresenceToken(SECRET, Date.now());
		await expect(
			guest.action(api.doorActions.unlockDoor, {
				lock: "downstairs",
				presence,
			})
		).toBeRefusedAs("DoorNotAvailable");
		expect(provider.calls.actuations).toEqual([]);
	});

	it("refuses a forged presence token without actuating", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const provider = fake();
		setDoorProviderForTests(provider);
		const presence = await mintPresenceToken("wrong-secret", Date.now());
		await expect(
			board.action(api.doorActions.unlockDoor, {
				lock: "upstairs",
				presence,
			})
		).toBeRefusedAs("NotOnBuildingNetwork");
		expect(provider.calls.actuations).toEqual([]);
	});

	it("refuses an expired presence token", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const provider = fake();
		setDoorProviderForTests(provider);
		const presence = await mintPresenceToken(SECRET, Date.now() - 60_000);
		await expect(
			board.action(api.doorActions.unlockDoor, {
				lock: "upstairs",
				presence,
			})
		).toBeRefusedAs("NotOnBuildingNetwork");
		expect(provider.calls.actuations).toEqual([]);
	});

	it("refuses when unlock is not configured", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		vi.stubEnv("DOOR_PRESENCE_SECRET", "");
		setDoorProviderForTests(fake());
		await expect(
			board.action(api.doorActions.unlockDoor, {
				lock: "upstairs",
				presence: "x.y",
			})
		).toBeRefusedAs("DoorNotConfigured");
	});

	it("reports an offline lock and logs a failure", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const provider = fake(false);
		setDoorProviderForTests(provider);
		const presence = await mintPresenceToken(SECRET, Date.now());
		expect(
			await board.action(api.doorActions.unlockDoor, {
				lock: "upstairs",
				presence,
			})
		).toEqual({ status: "offline" });
		expect(provider.calls.actuations).toEqual([]);
		expect(await firstLogRow(backend)).toMatchObject({
			operation: "unlock",
			outcome: "failed",
			slot: "upstairs",
			detail: "offline",
			lockNames: ["J Floor City - Upstairs"],
		});
	});

	it("reports a busy lock as busy and logs it as busy, not failed", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const provider = fake();
		provider.busyLocks.add(DN);
		setDoorProviderForTests(provider);
		const presence = await mintPresenceToken(SECRET, Date.now());
		expect(
			await board.action(api.doorActions.unlockDoor, {
				lock: "downstairs",
				presence,
			})
		).toEqual({ status: "busy" });
		expect(provider.calls.actuations).toEqual([]);
		expect(await firstLogRow(backend)).toMatchObject({
			operation: "unlock",
			outcome: "busy",
			slot: "downstairs",
		});
	});

	it("debounces a second tap on the SAME door within the debounce window", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const provider = fake();
		setDoorProviderForTests(provider);
		const presence = await mintPresenceToken(SECRET, Date.now());
		await board.action(api.doorActions.unlockDoor, {
			lock: "downstairs",
			presence,
		});
		expect(
			await board.action(api.doorActions.unlockDoor, {
				lock: "downstairs",
				presence,
			})
		).toEqual({ status: "debounced" });
		expect(provider.calls.actuations).toEqual([["downstairs", "unlock"]]);
		expect(await logRows(backend)).toHaveLength(1);
	});

	it("lets a repeat tap through once the last action's durationMs has passed", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const provider = fake();
		setDoorProviderForTests(provider);
		const presence = await mintPresenceToken(SECRET, Date.now());
		await seedOkRow(backend, board.id, {
			at: Date.now() - 4_000,
			durationMs: 3_000,
		});
		expect(
			await board.action(api.doorActions.unlockDoor, {
				lock: "downstairs",
				presence,
			})
		).toEqual({ status: "ok", attemptId: ANY_ID });
		expect(provider.calls.actuations).toEqual([["downstairs", "unlock"]]);
	});

	it("still debounces a repeat tap inside the last action's durationMs", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const provider = fake();
		setDoorProviderForTests(provider);
		const presence = await mintPresenceToken(SECRET, Date.now());
		await seedOkRow(backend, board.id, {
			at: Date.now() - 2_000,
			durationMs: 3_000,
		});
		expect(
			await board.action(api.doorActions.unlockDoor, {
				lock: "downstairs",
				presence,
			})
		).toEqual({ status: "debounced" });
		expect(provider.calls.actuations).toEqual([]);
	});

	it("does not debounce after an ok row without a durationMs", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const provider = fake();
		setDoorProviderForTests(provider);
		const presence = await mintPresenceToken(SECRET, Date.now());
		await seedOkRow(backend, board.id, { at: Date.now() - 1 });
		expect(
			await board.action(api.doorActions.unlockDoor, {
				lock: "downstairs",
				presence,
			})
		).toEqual({ status: "ok", attemptId: ANY_ID });
	});

	it("does not debounce a different door within the same window", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const provider = fake();
		setDoorProviderForTests(provider);
		const presence = await mintPresenceToken(SECRET, Date.now());
		expect(
			await board.action(api.doorActions.unlockDoor, {
				lock: "downstairs",
				presence,
			})
		).toEqual({ status: "ok", attemptId: ANY_ID });
		expect(
			await board.action(api.doorActions.unlockDoor, {
				lock: "upstairs",
				presence,
			})
		).toEqual({ status: "ok", attemptId: ANY_ID });
		expect(provider.calls.actuations).toEqual([
			["downstairs", "unlock"],
			["upstairs", "unlock"],
		]);
		expect(await logRows(backend)).toHaveLength(2);
	});

	it("logs a thrown provider failure and rethrows", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const provider = fake();
		provider.failure = PROVIDER_FAILED;
		setDoorProviderForTests(provider);
		const presence = await mintPresenceToken(SECRET, Date.now());
		const data = await thrownData(
			board.action(api.doorActions.unlockDoor, {
				lock: "upstairs",
				presence,
			})
		);
		expect(data).toContain('"code":"DoorProviderFailed"');
		expect(data).not.toContain(PROVIDER_WORDS);
		expect(await firstLogRow(backend)).toMatchObject({
			operation: "unlock",
			outcome: "failed",
			slot: "upstairs",
			lockNames: ["upstairs"],
		});
		// The provider's own words are never written to the row, only to the logs.
		expect(await firstLogRow(backend)).not.toHaveProperty("detail");
		expect(JSON.stringify(await logRows(backend))).not.toContain(
			PROVIDER_WORDS
		);
	});

	it("lockDoor locks the upstairs door and logs a lock row", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const provider = fake();
		setDoorProviderForTests(provider);
		const presence = await mintPresenceToken(SECRET, Date.now());
		expect(
			await board.action(api.doorActions.lockDoor, {
				lock: "upstairs",
				presence,
			})
		).toEqual({ status: "ok", attemptId: ANY_ID });
		expect(provider.calls.actuations).toEqual([["upstairs", "lock"]]);
		const rows = await logRows(backend);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			kind: "door.lock",
			trigger: "app",
			outcome: "ok",
			slot: "upstairs",
			lockNames: ["J Floor City - Upstairs"],
		});
		expect(rows[0]).not.toHaveProperty("detail");
	});

	it("a successful lock or unlock drops the door's cached position, so the next read goes to the provider", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const provider = fake();
		setDoorProviderForTests(provider);
		provider.setPosition("upstairs", "locked");
		await board.action(api.doorActions.doorPosition, { lock: "upstairs" });
		expect(provider.calls.positions).toEqual(["upstairs"]);
		const presence = await mintPresenceToken(SECRET, Date.now());
		await board.action(api.doorActions.unlockDoor, {
			lock: "upstairs",
			presence,
		});
		// The cache serves no reading after the action: its row, if any, is
		// the cleared marker.
		const rows = await backend.run(async (context) =>
			context.db.query("doorPositionCache").collect()
		);
		expect(rows.filter((row) => row.position !== "unknown")).toEqual([]);
		provider.setPosition("upstairs", "unlocked");
		expect(
			await board.action(api.doorActions.doorPosition, {
				lock: "upstairs",
			})
		).toBe("unlocked");
		expect(provider.calls.positions).toEqual(["upstairs", "upstairs"]);
	});

	it("lockDoor refuses a door that cannot lock (downstairs) before touching the provider", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const provider = fake();
		setDoorProviderForTests(provider);
		const presence = await mintPresenceToken(SECRET, Date.now());
		await expect(
			board.action(api.doorActions.lockDoor, {
				lock: "downstairs",
				presence,
			})
		).toBeRefusedAs("DoorLocksItself");
		expect(provider.calls.actuations).toEqual([]);
		expect(await logRows(backend)).toHaveLength(0);
	});

	it("lockDoor refuses a forged presence token without actuating", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const provider = fake();
		setDoorProviderForTests(provider);
		const presence = await mintPresenceToken("wrong-secret", Date.now());
		await expect(
			board.action(api.doorActions.lockDoor, {
				lock: "upstairs",
				presence,
			})
		).toBeRefusedAs("NotOnBuildingNetwork");
		expect(provider.calls.actuations).toEqual([]);
	});

	it("lockDoor locks upstairs for a member", async () => {
		const backend = convexTest(schema, modules);
		const member = await someoneIn("member").signsInTo(backend);
		const provider = fake();
		setDoorProviderForTests(provider);
		const presence = await mintPresenceToken(SECRET, Date.now());
		expect(
			await member.action(api.doorActions.lockDoor, {
				lock: "upstairs",
				presence,
			})
		).toEqual({ status: "ok", attemptId: ANY_ID });
		expect(provider.calls.actuations).toEqual([["upstairs", "lock"]]);
	});

	it("lockDoor refuses a member the board has shut out (force_off) without actuating", async () => {
		const backend = convexTest(schema, modules);
		const member = await someoneIn("member", {
			door: { override: "force_off", reason: "under review" },
		}).signsInTo(backend);
		const provider = fake();
		setDoorProviderForTests(provider);
		const presence = await mintPresenceToken(SECRET, Date.now());
		await expect(
			member.action(api.doorActions.lockDoor, {
				lock: "upstairs",
				presence,
			})
		).toBeRefusedAs("DoorNotAvailable");
		expect(provider.calls.actuations).toEqual([]);
	});

	it("lockDoor reports an offline lock and logs a failed lock row", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const provider = fake(false);
		setDoorProviderForTests(provider);
		const presence = await mintPresenceToken(SECRET, Date.now());
		expect(
			await board.action(api.doorActions.lockDoor, {
				lock: "upstairs",
				presence,
			})
		).toEqual({ status: "offline" });
		expect(provider.calls.actuations).toEqual([]);
		expect(await firstLogRow(backend)).toMatchObject({
			operation: "lock",
			outcome: "failed",
			slot: "upstairs",
			detail: "offline",
		});
	});

	it("debounces a repeat LOCK on the same door within the debounce window", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const provider = fake();
		setDoorProviderForTests(provider);
		const presence = await mintPresenceToken(SECRET, Date.now());
		await board.action(api.doorActions.lockDoor, {
			lock: "upstairs",
			presence,
		});
		expect(
			await board.action(api.doorActions.lockDoor, {
				lock: "upstairs",
				presence,
			})
		).toEqual({ status: "debounced" });
		expect(provider.calls.actuations).toEqual([["upstairs", "lock"]]);
		expect(await logRows(backend)).toHaveLength(1);
	});

	it("does not debounce a lock right after an unlock of the same door", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const provider = fake();
		setDoorProviderForTests(provider);
		const presence = await mintPresenceToken(SECRET, Date.now());
		expect(
			await board.action(api.doorActions.unlockDoor, {
				lock: "upstairs",
				presence,
			})
		).toEqual({ status: "ok", attemptId: ANY_ID });
		expect(
			await board.action(api.doorActions.lockDoor, {
				lock: "upstairs",
				presence,
			})
		).toEqual({ status: "ok", attemptId: ANY_ID });
		// And back again: the newest row is now the lock, so an unlock is new.
		expect(
			await board.action(api.doorActions.unlockDoor, {
				lock: "upstairs",
				presence,
			})
		).toEqual({ status: "ok", attemptId: ANY_ID });
		expect(provider.calls.actuations).toEqual([
			["upstairs", "unlock"],
			["upstairs", "lock"],
			["upstairs", "unlock"],
		]);
		expect(await logRows(backend)).toHaveLength(3);
	});

	it("lockDoor logs a thrown provider failure as a lock row and rethrows", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const provider = fake();
		provider.failure = PROVIDER_FAILED;
		setDoorProviderForTests(provider);
		const presence = await mintPresenceToken(SECRET, Date.now());
		const data = await thrownData(
			board.action(api.doorActions.lockDoor, {
				lock: "upstairs",
				presence,
			})
		);
		expect(data).toContain('"code":"DoorProviderFailed"');
		expect(data).not.toContain(PROVIDER_WORDS);
		expect(await firstLogRow(backend)).toMatchObject({
			operation: "lock",
			outcome: "failed",
			slot: "upstairs",
		});
		expect(await firstLogRow(backend)).not.toHaveProperty("detail");
	});

	async function unlock(board: SignedIn, lock: "downstairs" | "upstairs") {
		const presence = await mintPresenceToken(SECRET, Date.now());
		return board.action(api.doorActions.unlockDoor, { lock, presence });
	}

	it("confirms an unlock when the door reacts, then stops reading the door", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const provider = fake();
		provider.queuePositions("downstairs", [
			"locked",
			"unlocking",
			"unlocked",
		]);
		setDoorProviderForTests(provider);
		await signIn(board);
		const requestedAt = Date.now();
		const outcome = await unlock(board, "downstairs");
		const [accepted] = await logRows(backend);
		expect(outcome).toEqual({ status: "ok", attemptId: accepted._id });
		expect(accepted).toMatchObject({ actuation: "accepted", requestedAt });
		await runPolls(backend, 2 * CONFIRM_POLL_MS);
		expect(await firstLogRow(backend)).toMatchObject({
			actuation: "actuated",
			requestedAt,
			actuatedAt: requestedAt + 2 * CONFIRM_POLL_MS,
		});
		await runPolls(backend, CONFIRM_WINDOW_MS);
		expect(provider.calls.positions).toEqual(["downstairs", "downstairs"]);
		expect(await firstLogRow(backend)).toMatchObject({
			actuation: "actuated",
			actuatedAt: requestedAt + 2 * CONFIRM_POLL_MS,
		});
	});

	it("marks an unlock unconfirmed when the door never reacts within the window", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const provider = fake();
		provider.setPosition("downstairs", "locked");
		setDoorProviderForTests(provider);
		await signIn(board);
		const requestedAt = Date.now();
		await unlock(board, "downstairs");
		await runPolls(backend, CONFIRM_WINDOW_MS);
		const [row] = await logRows(backend);
		expect(row).toMatchObject({ actuation: "unconfirmed", requestedAt });
		expect(row.actuatedAt).toBeUndefined();
		expect(provider.calls.positions).toHaveLength(
			CONFIRM_WINDOW_MS / CONFIRM_POLL_MS - 1
		);
	});

	it("keeps polling through a failed and an offline read, and confirms a later reaction", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const provider = fake();
		provider.queuePositions("downstairs", [
			"locked",
			"offline",
			"unlocking",
		]);
		const read = provider.position.bind(provider);
		let reads = 0;
		provider.position = (slot) => {
			reads += 1;
			return reads === 1 ? errAsync(READ_FAILED) : read(slot);
		};
		setDoorProviderForTests(provider);
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		await signIn(board);
		const requestedAt = Date.now();
		await unlock(board, "downstairs");
		await runPolls(backend, 4 * CONFIRM_POLL_MS);
		expect(warn).toHaveBeenCalledWith(
			expect.stringContaining("read failed")
		);
		expect(await firstLogRow(backend)).toMatchObject({
			actuation: "actuated",
			actuatedAt: requestedAt + 4 * CONFIRM_POLL_MS,
		});
	});

	it("an unlock sent to a door that already reads unlocked is actuated at once and polls nothing", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const provider = fake();
		provider.setPosition("upstairs", "unlocked");
		setDoorProviderForTests(provider);
		const requestedAt = Date.now();
		await unlock(board, "upstairs");
		expect(await firstLogRow(backend)).toMatchObject({
			actuation: "actuated",
			requestedAt,
			actuatedAt: requestedAt,
		});
		expect(await scheduledJobs(backend)).toEqual([]);
		expect(provider.calls.positions).toEqual([]);
	});

	it("an unlock sent to a door that relocks by itself, still reading unlocked, waits for a reading of its own", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const provider = fake();
		provider.queuePositions("downstairs", [
			"unlocked",
			"locked",
			"unlocking",
		]);
		setDoorProviderForTests(provider);
		await signIn(board);
		const requestedAt = Date.now();
		await unlock(board, "downstairs");
		expect(await firstLogRow(backend)).toMatchObject({
			actuation: "accepted",
			requestedAt,
		});
		await runPolls(backend, 2 * CONFIRM_POLL_MS);
		expect(await firstLogRow(backend)).toMatchObject({
			actuation: "accepted",
		});
		await runPolls(backend, CONFIRM_POLL_MS);
		expect(await firstLogRow(backend)).toMatchObject({
			actuation: "actuated",
			actuatedAt: requestedAt + 3 * CONFIRM_POLL_MS,
		});
	});

	it("an accepted unlock whose attempt row cannot be written still reports ok, with no attempt to follow", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const provider = fake();
		const actuate = provider.actuate.bind(provider);
		provider.actuate = (slot, action) =>
			actuate(slot, action).map((result) =>
				result.status === "ok"
					? // An invalid positionBefore deliberately makes the attempt row write fail.
						{ ...result, positionBefore: "jammed" as never }
					: result
			);
		setDoorProviderForTests(provider);
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		expect(await unlock(board, "downstairs")).toEqual({
			status: "ok",
			attemptId: null,
		});
		expect(provider.calls.actuations).toEqual([["downstairs", "unlock"]]);
		expect(error).toHaveBeenCalledWith(
			expect.stringContaining("audit row lost")
		);
		expect(await logRows(backend)).toEqual([]);
		expect(await scheduledJobs(backend)).toEqual([]);
	});

	const REFUSALS: [string, (provider: FakeDoorProvider) => void][] = [
		[
			"offline",
			(provider) => {
				provider.offline.add(DN);
			},
		],
		[
			"busy",
			(provider) => {
				provider.busyLocks.add(DN);
			},
		],
		[
			"thrown",
			(provider) => {
				provider.failure = PROVIDER_FAILED;
			},
		],
	];

	it.each(REFUSALS)(
		"a %s refusal's row carries no attempt and schedules nothing",
		async (label, arrange) => {
			const backend = convexTest(schema, modules);
			const board = await someoneIn("board").signsInTo(backend);
			const provider = fake();
			arrange(provider);
			setDoorProviderForTests(provider);
			const run = unlock(board, "downstairs");
			// oxlint-disable-next-line unicorn/prefer-ternary -- each branch awaits its own assertion; a ternary hides the await from valid-expect
			if (label === "thrown") {
				await expect(run).toBeRefusedAs("DoorProviderFailed");
			} else {
				await expect(run).resolves.toEqual({ status: label });
			}
			const [row] = await logRows(backend);
			expect(row).not.toHaveProperty("actuation");
			expect(row).not.toHaveProperty("requestedAt");
			expect(row).not.toHaveProperty("actuatedAt");
			expect(await scheduledJobs(backend)).toEqual([]);
		}
	);
});

function fakeWithLockedUpstairs() {
	const provider = new FakeDoorProvider({
		identities: [],
		locks: [
			{ lockId: DN, name: "J Floor City - Downstairs" },
			{ lockId: UP, name: "J Floor City - Upstairs" },
		],
	});
	provider.setPosition("upstairs", "locked");
	setDoorProviderForTests(provider);
	return provider;
}

describe("doorPosition", () => {
	const BOARD = "board@example.com";

	afterEach(() => {
		setDoorProviderForTests(undefined);
		vi.useRealTimers();
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("refuses the downstairs door, whose position is not shown", async () => {
		const board = await someoneIn("board").signsInTo(
			convexTest(schema, modules)
		);
		const provider = fakeWithLockedUpstairs();
		await expect(
			board.action(api.doorActions.doorPosition, { lock: "downstairs" })
		).toBeRefusedAs("DoorPositionNotShown");
		expect(provider.calls.positions).toEqual([]);
	});

	it("refuses a caller the door does not open for", async () => {
		const member = await someoneIn("member", {
			door: { override: "force_off", reason: "under review" },
		}).signsInTo(convexTest(schema, modules));
		const provider = fakeWithLockedUpstairs();
		await expect(
			member.action(api.doorActions.doorPosition, { lock: "upstairs" })
		).toBeRefusedAs("DoorPositionNotAvailable");
		expect(provider.calls.positions).toEqual([]);
	});

	it("reads the provider once, then serves the cache within the TTL", async () => {
		const board = await someoneIn("board").signsInTo(
			convexTest(schema, modules)
		);
		const provider = fakeWithLockedUpstairs();
		expect(
			await board.action(api.doorActions.doorPosition, {
				lock: "upstairs",
			})
		).toBe("locked");
		provider.setPosition("upstairs", "unlocked");
		expect(
			await board.action(api.doorActions.doorPosition, {
				lock: "upstairs",
			})
		).toBe("locked");
		expect(provider.calls.positions).toEqual(["upstairs"]);
	});

	it("serves the cache for fresh within 5s of the last read", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
		const board = await someoneIn("board").signsInTo(
			convexTest(schema, modules)
		);
		const provider = fakeWithLockedUpstairs();
		await board.action(api.doorActions.doorPosition, { lock: "upstairs" });
		vi.setSystemTime(new Date("2026-01-01T00:00:04Z"));
		provider.setPosition("upstairs", "unlocked");
		expect(
			await board.action(api.doorActions.doorPosition, {
				lock: "upstairs",
				fresh: true,
			})
		).toBe("locked");
		expect(provider.calls.positions).toEqual(["upstairs"]);
	});

	it("reads the provider again when fresh is set after 5s", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
		const board = await someoneIn("board").signsInTo(
			convexTest(schema, modules)
		);
		const provider = fakeWithLockedUpstairs();
		await board.action(api.doorActions.doorPosition, { lock: "upstairs" });
		vi.setSystemTime(new Date("2026-01-01T00:00:06Z"));
		provider.setPosition("upstairs", "unlocked");
		expect(
			await board.action(api.doorActions.doorPosition, {
				lock: "upstairs",
				fresh: true,
			})
		).toBe("unlocked");
		expect(provider.calls.positions).toEqual(["upstairs", "upstairs"]);
	});

	it("reads the provider again once the cache is older than the TTL", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
		const board = await someoneIn("board").signsInTo(
			convexTest(schema, modules)
		);
		const provider = fakeWithLockedUpstairs();
		await board.action(api.doorActions.doorPosition, { lock: "upstairs" });
		vi.setSystemTime(new Date("2026-01-01T00:00:16Z"));
		provider.setPosition("upstairs", "unlocked");
		expect(
			await board.action(api.doorActions.doorPosition, {
				lock: "upstairs",
			})
		).toBe("unlocked");
		expect(provider.calls.positions).toEqual(["upstairs", "upstairs"]);
	});

	it("still returns the position when the cache write fails", async () => {
		const provider = fakeWithLockedUpstairs();
		const backend = convexTest(schema, modules);
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		await backend.run(async (context) => {
			await context.db.insert("people", {
				email: BOARD,
				firstName: "Bo",
				lastName: "Ard",
				tier: "board",
				stage: "active",
				stageSince: Date.now(),
			} as never);
			// Two rows for one slot make the cache upsert's `.unique()` throw.
			for (const checkedAt of [1, 2])
				await context.db.insert("doorPositionCache", {
					slot: "upstairs",
					position: "unlocked",
					checkedAt,
				});
		});
		expect(
			await backend
				.withIdentity({ email: BOARD })
				.action(api.doorActions.doorPosition, {
					lock: "upstairs",
					fresh: true,
				})
		).toBe("locked");
		expect(provider.calls.positions).toEqual(["upstairs"]);
		expect(error).toHaveBeenCalledWith(
			expect.stringContaining("cache write failed")
		);
	});

	describe("when the provider read fails", () => {
		it("answers offline, and caches nothing, when the lock is known offline", async () => {
			const backend = convexTest(schema, modules);
			const board = await someoneIn("board").signsInTo(backend);
			await storeLockFault(backend, offlineLock());
			failingPositions();
			const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

			expect(
				await board.action(api.doorActions.doorPosition, {
					lock: "upstairs",
				})
			).toBe("offline");
			expect(warn).toHaveBeenCalledWith(
				expect.stringContaining("read failed")
			);
			expect(
				await backend.run((context) =>
					context.db.query("doorPositionCache").collect()
				)
			).toEqual([]);
		});

		it("still answers when the failure cannot be stored", async () => {
			const backend = convexTest(schema, modules);
			const board = await someoneIn("board").signsInTo(backend);
			await storeLockFault(backend, offlineLock());
			failingPositions();
			vi.spyOn(console, "warn").mockImplementation(() => {});
			const error = vi
				.spyOn(console, "error")
				.mockImplementation(() => {});
			// Two rows for one slot make the note's `.unique()` throw.
			await backend.run(async (context) => {
				for (const failedAt of [1, 2])
					await context.db.insert("doorReadFailures", {
						slot: "upstairs",
						failedAt,
					});
			});

			expect(
				await board.action(api.doorActions.doorPosition, {
					lock: "upstairs",
				})
			).toBe("offline");
			expect(error).toHaveBeenCalledWith(
				expect.stringContaining("failure note not stored")
			);
		});

		it("answers offline for a lock the poll read offline, whatever its battery phase", async () => {
			const backend = convexTest(schema, modules);
			const board = await someoneIn("board").signsInTo(backend);
			await storeLockFault(backend, {
				slot: "upstairs",
				fault: { phase: "batteryDead" },
				online: false,
				readAt: Date.now(),
			});
			failingPositions();
			vi.spyOn(console, "warn").mockImplementation(() => {});

			expect(
				await board.action(api.doorActions.doorPosition, {
					lock: "upstairs",
				})
			).toBe("offline");
		});

		it("refuses as before when the lock is known to work", async () => {
			const backend = convexTest(schema, modules);
			const board = await someoneIn("board").signsInTo(backend);
			await storeLockFault(backend, {
				slot: "upstairs",
				fault: { phase: "healthy" },
			});
			failingPositions();
			const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

			await expect(
				board.action(api.doorActions.doorPosition, { lock: "upstairs" })
			).toBeRefusedAs("DoorProviderFailed");
			expect(warn).toHaveBeenCalledWith(
				expect.stringContaining("read failed")
			);
		});

		it("refuses as before when the lock does not respond to the app", async () => {
			const backend = convexTest(schema, modules);
			const board = await someoneIn("board").signsInTo(backend);
			await storeLockFault(backend, {
				slot: "upstairs",
				responding: false,
			});
			failingPositions();
			vi.spyOn(console, "warn").mockImplementation(() => {});

			await expect(
				board.action(api.doorActions.doorPosition, { lock: "upstairs" })
			).toBeRefusedAs("DoorProviderFailed");
		});

		it("refuses as before when no fault row is stored", async () => {
			const backend = convexTest(schema, modules);
			const board = await someoneIn("board").signsInTo(backend);
			failingPositions();
			vi.spyOn(console, "warn").mockImplementation(() => {});

			await expect(
				board.action(api.doorActions.doorPosition, { lock: "upstairs" })
			).toBeRefusedAs("DoorProviderFailed");
		});

		it("keeps a successful read over a stored offline row", async () => {
			const backend = convexTest(schema, modules);
			const board = await someoneIn("board").signsInTo(backend);
			await storeLockFault(backend, offlineLock());
			fakeWithLockedUpstairs();

			expect(
				await board.action(api.doorActions.doorPosition, {
					lock: "upstairs",
				})
			).toBe("locked");
		});

		it("refuses with the read's own error when the door has no lock id, and notes no failure", async () => {
			const backend = convexTest(schema, modules);
			const board = await someoneIn("board").signsInTo(backend);
			await storeLockFault(backend, offlineLock());
			const provider = fakeWithLockedUpstairs();
			provider.position = () =>
				errAsync({
					type: "DoorProviderNotConfigured",
					detail: "no lock id for upstairs",
				});
			vi.spyOn(console, "warn").mockImplementation(() => {});

			await expect(
				board.action(api.doorActions.doorPosition, { lock: "upstairs" })
			).toBeRefusedAs("DoorProviderNotConfigured");
			expect(
				await backend.run((context) =>
					context.db.query("doorReadFailures").collect()
				)
			).toEqual([]);
		});

		it("refuses as before when no door provider is configured", async () => {
			const backend = convexTest(schema, modules);
			const board = await someoneIn("board").signsInTo(backend);
			await storeLockFault(backend, offlineLock());
			setDoorProviderForTests(undefined);

			await expect(
				board.action(api.doorActions.doorPosition, { lock: "upstairs" })
			).toBeRefusedAs("DoorProviderNotConfigured");
		});
	});
});

function failingPositions() {
	const provider = fakeWithLockedUpstairs();
	provider.position = () => errAsync(READ_FAILED);
	return provider;
}

function recordFetch(): { calls: string[] } {
	const calls: string[] = [];
	vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
		calls.push(`${init?.method ?? "GET"} ${input}`);
		return Promise.reject(
			new Error("the lock provider must not be called")
		);
	});
	return { calls };
}

async function boardMember(): Promise<ReturnType<typeof convexTest>> {
	vi.stubEnv("DOOR_PRESENCE_SECRET", "presence-secret");
	const backend = convexTest(schema, modules);
	await backend.run(async (context) => {
		await context.db.insert("people", {
			email: EMAIL,
			firstName: "Ada",
			lastName: "",
			tier: "board",
			stage: "active",
			stageSince: Date.now(),
		});
	});
	return backend;
}

/**
 * A door action writes to the real lock account. With no test provider
 * injected and door writes not opted in (the test process never opts in), it
 * refuses with a readable error and sends nothing. Which setting opts in is
 * the adapter's business, pinned by its own test.
 */
describe("door actions without a test provider while door writes are disabled", () => {
	afterEach(() => {
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
	});

	it("unlockDoor refuses and calls the provider not at all", async () => {
		const backend = await boardMember();
		const { calls } = recordFetch();
		const presence = await mintPresenceToken("presence-secret", Date.now());
		await expect(
			backend
				.withIdentity({ email: EMAIL })
				.action(api.doorActions.unlockDoor, {
					lock: "downstairs",
					presence,
				})
		).toBeRefusedAs("DoorWritesDisabled");
		expect(calls).toEqual([]);
	});

	it("lockDoor refuses and calls the provider not at all", async () => {
		const backend = await boardMember();
		const { calls } = recordFetch();
		const presence = await mintPresenceToken("presence-secret", Date.now());
		await expect(
			backend
				.withIdentity({ email: EMAIL })
				.action(api.doorActions.lockDoor, {
					lock: "upstairs",
					presence,
				})
		).toBeRefusedAs("DoorWritesDisabled");
		expect(calls).toEqual([]);
	});
});

function emptyFake() {
	const provider = new FakeDoorProvider({ identities: [], locks: [] });
	setDoorProviderForTests(provider);
	return provider;
}

describe("pollActuation", () => {
	const T0 = Date.UTC(2026, 9, 8, 12, 0);

	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(T0);
	});

	afterEach(() => {
		setDoorProviderForTests(undefined);
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	async function acceptedAttempt() {
		const backend = convexTest(schema, modules);
		const id = await backend.run(async (context) => {
			const personId = await context.db.insert("people", {
				email: EMAIL,
				firstName: "Ada",
				lastName: "",
				tier: "board",
				stage: "active",
				stageSince: T0,
			});
			return context.db.insert("activityLog", {
				at: T0,
				kind: "door.unlock",
				module: "door",
				page: "space",
				actor: "person",
				actorId: personId,
				personId,
				label: "J Floor City - Downstairs",
				slot: "downstairs",
				outcome: "ok",
				details: {
					type: "door",
					trigger: "app",
					lockNames: ["J Floor City - Downstairs"],
					durationMs: FAKE_ACTION_DURATION_MS,
					actuation: "accepted",
					requestedAt: T0,
				},
			});
		});
		return { backend, id };
	}

	it("reads the door once and marks the attempt actuated when it reacted", async () => {
		const { backend, id } = await acceptedAttempt();
		const provider = emptyFake();
		provider.setPosition("downstairs", "unlocking");
		await backend.action(internal.doorActions.pollActuation, {
			id,
			slot: "downstairs",
			action: "unlock",
			positionBefore: "locked",
		});
		expect(provider.calls.positions).toEqual(["downstairs"]);
		expect(
			await backend.run(async (context) => context.db.get(id))
		).toMatchObject({
			details: { actuation: "actuated", actuatedAt: T0 },
		});
	});

	it("takes a failed read as no information and polls again", async () => {
		const { backend, id } = await acceptedAttempt();
		const provider = emptyFake();
		provider.position = () => errAsync(READ_FAILED);
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		await backend.action(internal.doorActions.pollActuation, {
			id,
			slot: "downstairs",
			action: "unlock",
			positionBefore: "locked",
		});
		expect(warn).toHaveBeenCalledWith(
			expect.stringContaining("read failed")
		);
		expect(
			await backend.run(async (context) => context.db.get(id))
		).toMatchObject({
			details: { actuation: "accepted" },
		});
		const jobs = await backend.run(async (context) =>
			context.db.system.query("_scheduled_functions").collect()
		);
		expect(jobs.map((job) => job.name)).toEqual([
			"doorActions:pollActuation",
		]);
	});
});

/** A provider whose position reads all fail, counting each read. */
function countingFailures() {
	const provider = fakeWithLockedUpstairs();
	const reads: string[] = [];
	provider.position = (slot) => {
		reads.push(slot);
		return errAsync(READ_FAILED);
	};
	return { reads };
}

describe("doorPosition: the shared failure and the offline answer", () => {
	const T0 = Date.UTC(2026, 9, 8, 12, 0);
	const MINUTE = 60_000;

	beforeEach(() => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(T0);
	});

	afterEach(() => {
		setDoorProviderForTests(undefined);
		vi.useRealTimers();
	});

	it("answers offline from the stored read for 30 minutes, then refuses", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		await storeLockFault(backend, offlineLock(T0));
		countingFailures();
		vi.spyOn(console, "warn").mockImplementation(() => {});
		function read() {
			return board.action(api.doorActions.doorPosition, {
				lock: "upstairs",
				fresh: true,
			});
		}

		vi.setSystemTime(T0 + 30 * MINUTE - 1);
		expect(await read()).toBe("offline");
		vi.setSystemTime(T0 + 30 * MINUTE + 10_000);
		await expect(read()).toBeRefusedAs("DoorProviderFailed");
	});

	it("gives one provider read for a failure, shared by every caller for 5 seconds", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const other = await someoneIn("member").signsInTo(backend);
		await storeLockFault(backend, offlineLock(T0));
		const { reads } = countingFailures();
		vi.spyOn(console, "warn").mockImplementation(() => {});
		function read(caller: typeof board) {
			return caller.action(api.doorActions.doorPosition, {
				lock: "upstairs",
				fresh: true,
			});
		}

		expect(await read(board)).toBe("offline");
		vi.setSystemTime(T0 + 1000);
		expect(await read(other)).toBe("offline");
		vi.setSystemTime(T0 + 4000);
		expect(await read(board)).toBe("offline");
		expect(reads).toEqual(["upstairs"]);

		vi.setSystemTime(T0 + 5000);
		expect(await read(other)).toBe("offline");
		expect(reads).toEqual(["upstairs", "upstairs"]);
	});

	it("replays a refusal for the same 5 seconds on a lock the app says works", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		await storeLockFault(backend, {
			slot: "upstairs",
			fault: { phase: "healthy" },
		});
		const { reads } = countingFailures();
		vi.spyOn(console, "warn").mockImplementation(() => {});

		await expect(
			board.action(api.doorActions.doorPosition, { lock: "upstairs" })
		).toBeRefusedAs("DoorProviderFailed");
		vi.setSystemTime(T0 + 1000);
		await expect(
			board.action(api.doorActions.doorPosition, { lock: "upstairs" })
		).toBeRefusedAs("DoorProviderFailed");
		expect(reads).toEqual(["upstairs"]);
	});

	it("refuses rather than offline once a newer read said locked, even after an accepted action", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		await storeLockFault(backend, offlineLock(T0));
		const provider = fakeWithLockedUpstairs();
		await board.action(api.doorActions.doorPosition, { lock: "upstairs" });
		vi.setSystemTime(T0 + MINUTE);
		provider.setPosition("upstairs", "locked");
		expect(
			await board.action(api.doorActions.doorPosition, {
				lock: "upstairs",
			})
		).toBe("locked");
		// What an accepted unlock or lock does to the cache.
		await backend.mutation(internal.doorInternal.clearDoorPositionCache, {
			slot: "upstairs",
		});

		vi.setSystemTime(T0 + 2 * MINUTE);
		provider.position = () => errAsync(READ_FAILED);
		vi.spyOn(console, "warn").mockImplementation(() => {});
		await expect(
			board.action(api.doorActions.doorPosition, { lock: "upstairs" })
		).toBeRefusedAs("DoorProviderFailed");
	});

	it("keeps answering offline after a read said so, before the poll has seen it", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		await storeLockFault(backend, {
			slot: "upstairs",
			fault: { phase: "healthy" },
			online: true,
			readAt: T0 - 5 * MINUTE,
		});
		const provider = fakeWithLockedUpstairs();
		provider.setPosition("upstairs", "offline");
		function read() {
			return board.action(api.doorActions.doorPosition, {
				lock: "upstairs",
			});
		}
		expect(await read()).toBe("offline");

		vi.setSystemTime(T0 + MINUTE);
		provider.position = () => errAsync(READ_FAILED);
		vi.spyOn(console, "warn").mockImplementation(() => {});
		expect(await read()).toBe("offline");
	});

	it("a later successful read clears the stored failure", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		await storeLockFault(backend, {
			slot: "upstairs",
			fault: { phase: "healthy" },
		});
		countingFailures();
		vi.spyOn(console, "warn").mockImplementation(() => {});
		await expect(
			board.action(api.doorActions.doorPosition, { lock: "upstairs" })
		).toBeRefusedAs("DoorProviderFailed");

		setDoorProviderForTests(undefined);
		fakeWithLockedUpstairs();
		vi.setSystemTime(T0 + 6000);
		expect(
			await board.action(api.doorActions.doorPosition, {
				lock: "upstairs",
			})
		).toBe("locked");
		expect(
			await backend.run((context) =>
				context.db.query("doorReadFailures").collect()
			)
		).toEqual([]);
	});
});
