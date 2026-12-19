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

import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { setDoorProviderForTests } from "../lib/doorProvider.ts";
import {
	FAKE_SLOT_LOCK_IDS,
	FakeDoorProvider,
} from "../lib/fakeDoorProvider.ts";
import { doorAlertKey, RENAG_MS } from "../opsAlerts.ts";
import schema from "../schema.ts";

import {
	setPushSenderForTests,
	type PushSender,
} from "./channels/pushSender.ts";

const dispatchFailure = vi.hoisted(() => ({
	failNext: false,
	headlines: [] as string[],
	details: [] as string[],
}));

vi.mock("./notify.ts", async (importOriginal) => {
	const actual = await importOriginal<typeof import("./notify.ts")>();
	return {
		...actual,
		notifyNow: ((...args: Parameters<typeof actual.notifyNow>) => {
			dispatchFailure.headlines.push(
				String((args[2] as { headline?: string }).headline)
			);
			dispatchFailure.details.push(
				String((args[2] as { detail?: string }).detail)
			);
			if (dispatchFailure.failNext) {
				dispatchFailure.failNext = false;
				dispatchFailure.headlines = [];
				return Promise.reject(new Error("dispatch down"));
			}
			return actual.notifyNow(...args);
		}) as typeof actual.notifyNow,
	};
});

const modules = import.meta.glob("/convex/**/*.*s");

const DOWN = FAKE_SLOT_LOCK_IDS.downstairs;
const UP = FAKE_SLOT_LOCK_IDS.upstairs;

/** Inject a fake door provider with both locks, `offline` ones unreachable. */
function stubLocks(offline: string[] = []) {
	const provider = new FakeDoorProvider({
		identities: [],
		locks: [
			{ lockId: DOWN, name: "Downstairs" },
			{ lockId: UP, name: "Upstairs" },
		],
	});
	for (const id of offline) provider.offline.add(id);
	setDoorProviderForTests(provider);
	return provider;
}

async function setup() {
	const backend = convexTest(schema, modules);
	await backend.run((context) =>
		context.db.insert("people", {
			email: "b@example.org",
			firstName: "B",
			lastName: "O",
			tier: "board",
			stage: "active",
			stageSince: Date.now(),
		})
	);
	return backend;
}

let log: MockInstance<typeof console.log>;
beforeEach(() => {
	log = vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
	dispatchFailure.failNext = false;
	setPushSenderForTests(undefined);
	setDoorProviderForTests(undefined);
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
});

function alertsSent(): number {
	return log.mock.calls.filter((call) =>
		String(call[0]).startsWith("[notify:doorAlert]")
	).length;
}

async function fingerprint(backend: TestConvex<typeof schema>, lockId = UP) {
	const row = await backend.run((context) =>
		context.db
			.query("opsAlerts")
			.withIndex("by_key", (range) =>
				range.eq("key", doorAlertKey(lockId))
			)
			.unique()
	);
	return row?.fingerprint;
}

describe("door poll", () => {
	it("seeds a healthy state silently, alerts once on offline, stays quiet while offline, and announces recovery", async () => {
		const backend = await setup();

		stubLocks();
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(await fingerprint(backend)).toBe("");
		expect(alertsSent()).toBe(0);

		stubLocks([UP]);
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(await fingerprint(backend)).toBe("check");
		expect(alertsSent()).toBe(1);

		await backend.action(internal.notify.doorPoll.poll, {});
		expect(alertsSent()).toBe(1);

		stubLocks();
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(await fingerprint(backend)).toBe("");
		expect(alertsSent()).toBe(2);
		expect(dispatchFailure.headlines.at(-1)).toBe(
			"Upstairs is back online."
		);
	});

	it("tells the board about each lock on its own", async () => {
		const backend = await setup();

		stubLocks([UP]);
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(await fingerprint(backend)).toBe("check");
		expect(alertsSent()).toBe(1);

		stubLocks([DOWN, UP]);
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(await fingerprint(backend)).toBe("check");
		expect(alertsSent()).toBe(2);
		expect(dispatchFailure.headlines.at(-1)).toBe("Downstairs offline.");
		expect(dispatchFailure.details.at(-1)).toBe(
			"The lock has dropped off the door provider, so the app cannot open it."
		);

		stubLocks([DOWN]);
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(alertsSent()).toBe(3);
		expect(dispatchFailure.headlines.at(-1)).toBe(
			"Upstairs is back online."
		);
	});

	it("alerts on the very first poll when a lock is already offline", async () => {
		const backend = await setup();
		stubLocks([UP]);
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(await fingerprint(backend)).toBe("check");
		expect(alertsSent()).toBe(1);
	});
});

describe("door poll without a configured door provider", () => {
	it("logs and skips, recording nothing", async () => {
		const backend = await setup();
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(await fingerprint(backend)).toBeUndefined();
		expect(alertsSent()).toBe(0);
		expect(
			log.mock.calls.some((call) =>
				String(call[0]).startsWith("[door-poll]")
			)
		).toBe(true);
	});
});

async function pushOnlyBoard() {
	const backend = convexTest(schema, modules);
	const personId = await backend.run((context) =>
		context.db.insert("people", {
			email: "b@example.org",
			firstName: "B",
			lastName: "O",
			tier: "board",
			stage: "active",
			stageSince: Date.now(),
			notificationPrefs: { doors: { push: true, email: false } },
		})
	);
	await backend.run((context) =>
		context.db.insert("pushSubscriptions", {
			personId,
			endpoint: "https://push/b",
			p256dh: "p",
			auth: "a",
			userAgent: "test",
			createdAt: Date.now(),
		})
	);
	return backend;
}

async function alertRow(backend: TestConvex<typeof schema>) {
	return backend.run((context) =>
		context.db
			.query("opsAlerts")
			.withIndex("by_key", (range) => range.eq("key", doorAlertKey(UP)))
			.unique()
	);
}

async function alertLastSentAt(backend: TestConvex<typeof schema>) {
	const row = await alertRow(backend);
	return row?.lastSentAt;
}

describe("door poll delivery", () => {
	beforeEach(() => {
		vi.stubEnv("VAPID_PUBLIC_KEY", "pub");
		vi.stubEnv("VAPID_PRIVATE_KEY", "priv");
		vi.stubEnv("VAPID_SUBJECT", "mailto:board@example.com");
	});

	it("retries an alert that reached nobody on the next poll", async () => {
		const backend = await pushOnlyBoard();
		setPushSenderForTests(() =>
			Promise.reject(new Error("push service down"))
		);
		vi.spyOn(console, "error").mockImplementation(() => {});
		vi.spyOn(console, "warn").mockImplementation(() => {});

		stubLocks([UP]);
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(await alertLastSentAt(backend)).toBe(0);

		const sender = vi.fn<PushSender>(() => Promise.resolve());
		setPushSenderForTests(sender);
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(sender).toHaveBeenCalledOnce();
		expect(await alertLastSentAt(backend)).toBeGreaterThan(0);

		await backend.action(internal.notify.doorPoll.poll, {});
		expect(sender).toHaveBeenCalledOnce();
	});

	it("re-sends the offline alert after a week while the lock stays offline", async () => {
		const backend = await pushOnlyBoard();
		const sender = vi.fn<PushSender>(() => Promise.resolve());
		setPushSenderForTests(sender);

		stubLocks([UP]);
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(sender).toHaveBeenCalledTimes(1);

		await backend.run(async (context) => {
			const row = await context.db
				.query("opsAlerts")
				.withIndex("by_key", (range) =>
					range.eq("key", doorAlertKey(UP))
				)
				.unique();
			if (row)
				await context.db.patch(row._id, {
					lastSentAt: Date.now() - RENAG_MS - 1000,
				});
		});
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(sender).toHaveBeenCalledTimes(2);
	});

	it("releases the claim when dispatch throws, then re-sends on the next poll", async () => {
		const backend = await pushOnlyBoard();
		const sender = vi.fn<PushSender>(() => Promise.resolve());
		setPushSenderForTests(sender);

		stubLocks([UP]);
		dispatchFailure.failNext = true;
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		await expect(
			backend.action(internal.notify.doorPoll.poll, {})
		).toBeRefusedAs("AlertNotSent");
		expect(logged).toHaveBeenCalledWith(
			`[alert] ${doorAlertKey(UP)} not sent`,
			expect.objectContaining({ message: "dispatch down" })
		);
		logged.mockRestore();
		expect(await alertLastSentAt(backend)).toBe(0);
		expect(sender).not.toHaveBeenCalled();

		await backend.action(internal.notify.doorPoll.poll, {});
		expect(sender).toHaveBeenCalledOnce();
		expect(await alertLastSentAt(backend)).toBeGreaterThan(0);
	});

	it("does not retry a back-online alert that reached nobody", async () => {
		const backend = await pushOnlyBoard();
		const sender = vi.fn<PushSender>(() => Promise.resolve());
		setPushSenderForTests(sender);
		stubLocks([UP]);
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(sender).toHaveBeenCalledTimes(1);

		vi.spyOn(console, "error").mockImplementation(() => {});
		setPushSenderForTests(() =>
			Promise.reject(new Error("push service down"))
		);
		stubLocks();
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(await alertLastSentAt(backend)).toBeGreaterThan(0);

		const later = vi.fn<PushSender>(() => Promise.resolve());
		setPushSenderForTests(later);
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(later).not.toHaveBeenCalled();
	});
});

const T0 = Date.UTC(2026, 9, 8, 12, 0);

/** The board person from `setup()`, and a member inserted for a second person. */
async function twoPeople() {
	const backend = await setup();
	const [board] = await backend.run((context) =>
		context.db.query("people").take(1)
	);
	const member = await backend.run((context) =>
		context.db.insert("people", {
			email: "member@example.org",
			firstName: "M",
			lastName: "Ember",
			tier: "member",
			stage: "active",
			stageSince: T0,
		})
	);
	return { backend, board: board._id, member };
}

/** Records one app attempt at `at`, as the door's unlock path does. */
async function seedAttempt(
	backend: TestConvex<typeof schema>,
	attempt: {
		at: number;
		personId: Id<"people">;
		slot: "downstairs" | "upstairs";
		lockName: string;
		actuation: "unconfirmed" | "actuated";
	}
) {
	vi.setSystemTime(attempt.at);
	await backend.mutation(internal.doorLog.recordAttempt, {
		action: "unlock",
		slot: attempt.slot,
		personId: attempt.personId,
		lockName: attempt.lockName,
		durationMs: 3000,
		positionBefore: "locked",
		actuation: attempt.actuation,
		requestedAt: attempt.at,
		...(attempt.actuation === "actuated" && { actuatedAt: attempt.at }),
	});
}

/** The streak that alerts: three unconfirmed attempts on one door, from the board person and the member. */
async function seedStreak(
	backend: TestConvex<typeof schema>,
	board: Id<"people">,
	member: Id<"people">,
	slot: "downstairs" | "upstairs" = "downstairs"
) {
	const lockName = slot === "upstairs" ? "Upstairs" : "Downstairs";
	await seedAttempt(backend, {
		at: T0,
		personId: board,
		slot,
		lockName,
		actuation: "unconfirmed",
	});
	await seedAttempt(backend, {
		at: T0 + 1000,
		personId: member,
		slot,
		lockName,
		actuation: "unconfirmed",
	});
	await seedAttempt(backend, {
		at: T0 + 2000,
		personId: board,
		slot,
		lockName,
		actuation: "unconfirmed",
	});
}

describe("unresponsive door alert", () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(T0);
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("alerts once when a lock's last three attempts never moved it, from two people", async () => {
		const { backend, board, member } = await twoPeople();
		stubLocks();
		await seedStreak(backend, board, member);

		await backend.action(internal.notify.doorPoll.poll, {});
		expect(await fingerprint(backend, DOWN)).toBe("check");
		expect(alertsSent()).toBe(1);
		expect(dispatchFailure.headlines.at(-1)).toBe(
			"Downstairs not responding."
		);
		expect(dispatchFailure.details.at(-1)).toBe(
			"The door provider accepts the app's commands, but the lock has not moved for its last 3 attempts, from 2 or more people. The provider may still report it online."
		);

		await backend.action(internal.notify.doorPoll.poll, {});
		expect(alertsSent()).toBe(1);
	});

	it("announces that the lock responds again once it moves", async () => {
		const { backend, board, member } = await twoPeople();
		stubLocks();
		await seedStreak(backend, board, member);
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(alertsSent()).toBe(1);

		await seedAttempt(backend, {
			at: T0 + 3000,
			personId: member,
			slot: "downstairs",
			lockName: "Downstairs",
			actuation: "actuated",
		});
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(await fingerprint(backend, DOWN)).toBe("");
		expect(alertsSent()).toBe(2);
		expect(dispatchFailure.headlines.at(-1)).toBe(
			"Downstairs responds again."
		);
	});

	it("stays silent when the same person's three attempts never moved the lock", async () => {
		const { backend, board } = await twoPeople();
		stubLocks();
		for (const offset of [0, 1000, 2000])
			await seedAttempt(backend, {
				at: T0 + offset,
				personId: board,
				slot: "downstairs",
				lockName: "Downstairs",
				actuation: "unconfirmed",
			});

		await backend.action(internal.notify.doorPoll.poll, {});
		expect(await fingerprint(backend, DOWN)).toBe("");
		expect(alertsSent()).toBe(0);
	});

	it("records the unresponsive alert before a failed provider read fails the poll", async () => {
		const { backend, board, member } = await twoPeople();
		const provider = stubLocks();
		await backend.action(internal.notify.doorPoll.poll, {});
		vi.spyOn(console, "warn").mockImplementation(() => {});
		await seedStreak(backend, board, member);
		provider.failure = {
			type: "DoorProviderFailed",
			detail: "provider down",
		};

		await expect(
			backend.action(internal.notify.doorPoll.poll, {})
		).toBeRefusedAs("DoorProviderFailed");
		expect(await fingerprint(backend, DOWN)).toBe("check");
		expect(alertsSent()).toBe(1);
	});
});

async function poll(backend: TestConvex<typeof schema>, minutes = 10) {
	vi.setSystemTime(Date.now() + minutes * 60_000);
	await backend.action(internal.notify.doorPoll.poll, {});
}

describe("one alert per broken lock", () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(T0);
		dispatchFailure.headlines = [];
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("warns about a low battery, then once more when that lock dies", async () => {
		const backend = await setup();
		const provider = stubLocks();
		provider.batteries.set(UP, { low: true, percent: 12 });
		await poll(backend);
		provider.offline.add(UP);
		await poll(backend);
		provider.offline.clear();
		await poll(backend);
		provider.offline.add(UP);
		await poll(backend);
		expect(dispatchFailure.headlines).toEqual([
			"Upstairs battery low.",
			"Upstairs stopped working, battery low.",
		]);
	});

	it("says once that a changed battery is fine, after an hour", async () => {
		const backend = await setup();
		const provider = stubLocks();
		provider.batteries.set(UP, { low: true });
		await poll(backend);
		provider.batteries.set(UP, { low: false });
		for (let tick = 0; tick < 8; tick++) await poll(backend);
		expect(dispatchFailure.headlines).toEqual([
			"Upstairs battery low.",
			"Upstairs battery is fine again.",
		]);
	});

	it("does not alert again when a lock that stopped responding goes offline and returns", async () => {
		const { backend, board, member } = await twoPeople();
		const provider = stubLocks();
		await seedStreak(backend, board, member);
		await poll(backend);
		provider.offline.add(DOWN);
		await poll(backend);
		provider.offline.clear();
		await poll(backend);
		expect(dispatchFailure.headlines).toEqual([
			"Downstairs not responding.",
		]);
	});

	it("tells the board the cause when a dead lock turns out to have a low battery", async () => {
		const backend = await setup();
		const provider = stubLocks([UP]);
		await poll(backend);
		provider.batteries.set(UP, { low: true });
		await poll(backend);
		expect(dispatchFailure.headlines).toEqual([
			"Upstairs offline.",
			"Upstairs stopped working, battery low.",
		]);
	});

	it("sends one message for two locks that fail together", async () => {
		const backend = await setup();
		stubLocks([DOWN, UP]);
		await poll(backend);
		expect(dispatchFailure.headlines).toEqual([
			"Downstairs, Upstairs offline.",
		]);
		expect(await fingerprint(backend, DOWN)).toBe("check");
		expect(await fingerprint(backend, UP)).toBe("check");
	});

	it("sends both messages when two locks have different news", async () => {
		const backend = await setup();
		const provider = stubLocks([UP]);
		provider.batteries.set(DOWN, { low: true });
		await poll(backend);
		expect(dispatchFailure.headlines).toEqual([
			"Downstairs battery low.",
			"Upstairs offline.",
		]);
	});

	it("a message that fails does not stop the other one", async () => {
		const backend = await setup();
		const provider = stubLocks([UP]);
		provider.batteries.set(DOWN, { low: true });
		dispatchFailure.failNext = true;
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		await expect(
			backend.action(internal.notify.doorPoll.poll, {})
		).toBeRefusedAs("AlertNotSent");
		logged.mockRestore();
		expect(dispatchFailure.headlines).toEqual(["Upstairs offline."]);

		dispatchFailure.headlines = [];
		await poll(backend);
		expect(dispatchFailure.headlines).toEqual(["Downstairs battery low."]);
	});

	it("the weekly reminder names what is wrong now", async () => {
		const { backend, board, member } = await twoPeople();
		const provider = stubLocks([UP]);
		await poll(backend);
		const announced = Date.now();
		provider.offline.clear();
		await seedStreak(backend, board, member, "upstairs");
		await poll(backend);
		expect(dispatchFailure.headlines).toEqual(["Upstairs offline."]);

		vi.setSystemTime(announced + RENAG_MS + 1000);
		await poll(backend);
		expect(dispatchFailure.headlines).toEqual([
			"Upstairs offline.",
			"Upstairs not responding.",
		]);
	});

	it("says once that the battery is fine after a lock that died gets a new one", async () => {
		const backend = await setup();
		const provider = stubLocks();
		provider.batteries.set(UP, { low: true });
		provider.offline.add(UP);
		await poll(backend);
		provider.offline.clear();
		provider.batteries.set(UP, { low: false });
		for (let tick = 0; tick < 8; tick++) await poll(backend);
		expect(dispatchFailure.headlines).toEqual([
			"Upstairs stopped working, battery low.",
			"Upstairs battery is fine again.",
		]);
	});

	it("still gives the all-clear when the poll that saw the recovery died", async () => {
		const backend = await setup();
		const provider = stubLocks([UP]);
		await poll(backend);
		provider.offline.clear();
		const read = await provider.readLockStatus();
		if (read.isOk())
			await backend.mutation(internal.lockFaults.advance, {
				locks: read.value,
				at: Date.now(),
			});
		await poll(backend);
		expect(dispatchFailure.headlines.at(-1)).toBe(
			"Upstairs is working again."
		);
	});

	it("a dead lock on a flat battery stays silent while it is online but not moving", async () => {
		const { backend, board, member } = await twoPeople();
		const provider = stubLocks([UP]);
		provider.batteries.set(UP, { low: true });
		await poll(backend);
		provider.offline.clear();
		await seedStreak(backend, board, member, "upstairs");
		await poll(backend);
		expect(dispatchFailure.headlines).toEqual([
			"Upstairs stopped working, battery low.",
		]);
	});

	it("tells the board the cause when a lock that does not respond reports a low battery", async () => {
		const { backend, board, member } = await twoPeople();
		const provider = stubLocks();
		await seedStreak(backend, board, member);
		await poll(backend);
		provider.batteries.set(DOWN, { low: true });
		await poll(backend);
		expect(dispatchFailure.headlines).toEqual([
			"Downstairs not responding.",
			"Downstairs stopped working, battery low.",
		]);
	});

	it("still tells the board about one lock when another lock's claim fails", async () => {
		const backend = await setup();
		stubLocks([DOWN, UP]);
		// Two rows under one key make the upstairs claim throw.
		const row = { key: doorAlertKey(UP), fingerprint: "", lastSentAt: T0 };
		const extra = await backend.run(async (context) => {
			await context.db.insert("opsAlerts", row);
			return context.db.insert("opsAlerts", row);
		});
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		await expect(poll(backend)).toBeRefusedAs("AlertNotSent");
		expect(logged).toHaveBeenCalledWith(
			expect.stringContaining(`[alert] ${doorAlertKey(UP)} not claimed`)
		);
		logged.mockRestore();
		expect(dispatchFailure.headlines).toEqual(["Downstairs offline."]);

		await backend.run((context) => context.db.delete(extra));
		await poll(backend);
		expect(dispatchFailure.headlines).toEqual([
			"Downstairs offline.",
			"Upstairs offline.",
		]);
	});

	it("names two locks that recover together in one sentence", async () => {
		const backend = await setup();
		const provider = stubLocks([DOWN, UP]);
		await poll(backend);
		provider.offline.clear();
		await poll(backend);
		expect(dispatchFailure.headlines.at(-1)).toBe(
			"Downstairs, Upstairs are back online."
		);
		expect(dispatchFailure.details.at(-1)).toBe(
			"The app can reach these locks again."
		);
	});
});
