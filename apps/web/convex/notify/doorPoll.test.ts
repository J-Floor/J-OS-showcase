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
import { FakeDoorProvider } from "../lib/fakeDoorProvider.ts";
import { DOOR_UNRESPONSIVE_ALERT_KEY, RENAG_MS } from "../opsAlerts.ts";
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

const DOWN = "1";
const UP = "2";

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

async function fingerprint(
	backend: TestConvex<typeof schema>,
	key = "door-online"
) {
	const row = await backend.run((context) =>
		context.db
			.query("opsAlerts")
			.withIndex("by_key", (range) => range.eq("key", key))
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
		expect(await fingerprint(backend)).toBe("2");
		expect(alertsSent()).toBe(1);

		await backend.action(internal.notify.doorPoll.poll, {});
		expect(alertsSent()).toBe(1);

		stubLocks();
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(await fingerprint(backend)).toBe("");
		expect(alertsSent()).toBe(2);
		expect(dispatchFailure.headlines.at(-1)).toBe(
			"Every door lock is back online."
		);
	});

	it("announces every change of the offline set and names the current one", async () => {
		const backend = await setup();

		stubLocks([UP]);
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(await fingerprint(backend)).toBe("2");
		expect(alertsSent()).toBe(1);

		stubLocks([DOWN, UP]);
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(await fingerprint(backend)).toBe("1,2");
		expect(alertsSent()).toBe(2);
		expect(dispatchFailure.headlines.at(-1)).toBe(
			"Downstairs, Upstairs offline."
		);
		expect(dispatchFailure.details.at(-1)).toBe(
			"These locks have dropped off the door provider, so the app cannot open them."
		);

		stubLocks([DOWN]);
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(await fingerprint(backend)).toBe("1");
		expect(alertsSent()).toBe(3);
		expect(dispatchFailure.headlines.at(-1)).toBe("Downstairs offline.");
		expect(dispatchFailure.details.at(-1)).toBe(
			"The lock has dropped off the door provider, so the app cannot open it."
		);
	});

	it("alerts on the very first poll when a lock is already offline", async () => {
		const backend = await setup();
		stubLocks([UP]);
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(await fingerprint(backend)).toBe("2");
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
			.withIndex("by_key", (range) => range.eq("key", "door-online"))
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

	it("re-sends the offline alert after a week with the same offline set", async () => {
		const backend = await pushOnlyBoard();
		const sender = vi.fn<PushSender>(() => Promise.resolve());
		setPushSenderForTests(sender);

		stubLocks([UP]);
		await backend.action(internal.notify.doorPoll.poll, {});
		expect(sender).toHaveBeenCalledTimes(1);

		await backend.run(async (context) => {
			const row = await context.db
				.query("opsAlerts")
				.withIndex("by_key", (range) => range.eq("key", "door-online"))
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
			"[alert] door-online not sent",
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

/** The streak that alerts: three unconfirmed downstairs attempts, from the board person and the member. */
async function seedStreak(
	backend: TestConvex<typeof schema>,
	board: Id<"people">,
	member: Id<"people">,
	oldestLockName = "Downstairs"
) {
	await seedAttempt(backend, {
		at: T0,
		personId: board,
		slot: "downstairs",
		lockName: oldestLockName,
		actuation: "unconfirmed",
	});
	await seedAttempt(backend, {
		at: T0 + 1000,
		personId: member,
		slot: "downstairs",
		lockName: "Downstairs",
		actuation: "unconfirmed",
	});
	await seedAttempt(backend, {
		at: T0 + 2000,
		personId: board,
		slot: "downstairs",
		lockName: "Downstairs",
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
		await seedStreak(backend, board, member, "Old door");

		await backend.action(internal.notify.doorPoll.poll, {});
		expect(await fingerprint(backend, DOOR_UNRESPONSIVE_ALERT_KEY)).toBe(
			"downstairs"
		);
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

	it("announces that every door responds again once the lock moves", async () => {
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
		expect(await fingerprint(backend, DOOR_UNRESPONSIVE_ALERT_KEY)).toBe(
			""
		);
		expect(alertsSent()).toBe(2);
		expect(dispatchFailure.headlines.at(-1)).toBe(
			"Every door responds again."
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
		expect(await fingerprint(backend, DOOR_UNRESPONSIVE_ALERT_KEY)).toBe(
			""
		);
		expect(alertsSent()).toBe(0);
	});

	it("records the unresponsive alert before a failed provider read fails the poll", async () => {
		const { backend, board, member } = await twoPeople();
		const provider = stubLocks();
		await seedStreak(backend, board, member);
		provider.failure = {
			type: "DoorProviderFailed",
			detail: "provider down",
		};

		await expect(
			backend.action(internal.notify.doorPoll.poll, {})
		).toBeRefusedAs("DoorProviderFailed");
		expect(await fingerprint(backend, DOOR_UNRESPONSIVE_ALERT_KEY)).toBe(
			"downstairs"
		);
		expect(alertsSent()).toBe(1);
	});
});
