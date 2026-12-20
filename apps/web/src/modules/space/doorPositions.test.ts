// @vitest-environment happy-dom
import { ConvexError } from "convex/values";
import { createRoot, createSignal } from "solid-js";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const { positionAsync } = vi.hoisted(() => ({ positionAsync: vi.fn() }));

vi.mock("convex-solidjs", () => ({
	useAction: () => ({ mutateAsync: positionAsync }),
}));

import { type DoorPosition } from "../../../convex/lib/doorProvider.ts";

import {
	type DoorRecord,
	type DoorReading,
	createDoorPositions,
	readingAfterFailure,
} from "./doorPositions.ts";

const SUCCESS_AT = Date.UTC(2026, 11, 20, 12);
const KEPT_MS = 60_000;
const POLL_MS = 30_000;
const RETRY_1_MS = 5_000;
const RETRY_2_MS = 10_000;

/** Each mounted owner, disposed after its test. */
const mounts: (() => void)[] = [];
let visibility: "visible" | "hidden" = "visible";

beforeEach(() => {
	vi.useFakeTimers();
	visibility = "visible";
	// A read nobody set up answers a locked door, not an undefined call.
	positionAsync.mockResolvedValue("locked");
	vi.spyOn(document, "visibilityState", "get").mockImplementation(
		() => visibility
	);
});

afterEach(() => {
	for (const dispose of mounts.splice(0)) dispose();
	positionAsync.mockReset();
	vi.restoreAllMocks();
	vi.useRealTimers();
});

/** The table in the spec: what a failed read leaves on the card. */
test.each<[string, DoorRecord | undefined, number, DoorReading]>([
	[
		"an offline lock stays offline, with no time limit",
		{ reading: "offline", succeededAt: SUCCESS_AT },
		SUCCESS_AT + 10 * KEPT_MS,
		"offline",
	],
	[
		"a door with no provider stays so, with no time limit",
		{ reading: "no-provider", succeededAt: SUCCESS_AT },
		SUCCESS_AT + 10 * KEPT_MS,
		"no-provider",
	],
	[
		"a locked reading is kept 1 ms before 60 s",
		{ reading: "locked", succeededAt: SUCCESS_AT },
		SUCCESS_AT + KEPT_MS - 1,
		"locked",
	],
	[
		"a locked reading is unknown at 60 s",
		{ reading: "locked", succeededAt: SUCCESS_AT },
		SUCCESS_AT + KEPT_MS,
		"unknown",
	],
	[
		"an unlocked reading is kept within 60 s",
		{ reading: "unlocked", succeededAt: SUCCESS_AT },
		SUCCESS_AT + 5_000,
		"unlocked",
	],
	[
		"an unlocked reading is unknown past 60 s",
		{ reading: "unlocked", succeededAt: SUCCESS_AT },
		SUCCESS_AT + KEPT_MS + 1_000,
		"unknown",
	],
	[
		"a clock that jumped back makes a position expired",
		{ reading: "locked", succeededAt: SUCCESS_AT },
		SUCCESS_AT - 1,
		"unknown",
	],
	["no reading yet is unknown at once", undefined, SUCCESS_AT, "unknown"],
	[
		"an unknown reading stays unknown",
		{ reading: "unknown", succeededAt: SUCCESS_AT },
		SUCCESS_AT,
		"unknown",
	],
	[
		"an unlocking bolt is unknown at once",
		{ reading: "unlocking", succeededAt: SUCCESS_AT },
		SUCCESS_AT,
		"unknown",
	],
	[
		"a locking bolt is unknown at once",
		{ reading: "locking", succeededAt: SUCCESS_AT },
		SUCCESS_AT,
		"unknown",
	],
])("%s", (_label, record, now, expected) => {
	expect(readingAfterFailure(record, now, UNRELATED_FAILURE)).toBe(expected);
});

/** A failure the server did not refuse on purpose: a plain error, a timeout. */
const UNRELATED_FAILURE = "Unknown";
const PROVIDER_FAILED = "DoorProviderFailed";

test.each<[string, DoorRecord, string, DoorReading]>([
	[
		"an offline lock that the server refuses to call offline is unknown",
		{ reading: "offline", succeededAt: SUCCESS_AT },
		PROVIDER_FAILED,
		"unknown",
	],
	[
		"an offline lock kept through a transport failure stays offline",
		{ reading: "offline", succeededAt: SUCCESS_AT },
		UNRELATED_FAILURE,
		"offline",
	],
	[
		"a door with no provider stays so through a provider refusal",
		{ reading: "no-provider", succeededAt: SUCCESS_AT },
		PROVIDER_FAILED,
		"no-provider",
	],
])("%s", (_label, record, code, expected) => {
	expect(readingAfterFailure(record, SUCCESS_AT, code)).toBe(expected);
});

/** Mounts the door owner with its enabled signal, and disposes it after the
 *  test. */
function mount(hasStatus: () => boolean = () => false) {
	const [enabled, setEnabled] = createSignal(true);
	const { doors, dispose } = createRoot((dispose) => ({
		doors: createDoorPositions({ enabled, hasStatus }),
		dispose,
	}));
	mounts.push(dispose);
	return { doors, dispose, setEnabled };
}

/** A read the test settles by hand; the next call of `positionAsync` gets it. */
function deferredRead() {
	const read: {
		resolve: (position: DoorPosition) => void;
		reject: (error: unknown) => void;
	} = { resolve() {}, reject() {} };
	positionAsync.mockReturnValueOnce(
		new Promise<DoorPosition>((resolve, reject) => {
			read.resolve = resolve;
			read.reject = reject;
		})
	);
	return read;
}

/** A read still out, which the test settles by hand. */
function pending() {
	const read: { resolve: (position: DoorPosition) => void } = {
		resolve() {},
	};
	positionAsync.mockReturnValueOnce(
		new Promise<DoorPosition>((resolve) => {
			read.resolve = resolve;
		})
	);
	return read;
}

async function flush() {
	await vi.advanceTimersByTimeAsync(0);
}

/** Every later read fails with a plain error (a provider outage). */
function failNext() {
	positionAsync.mockRejectedValue(new Error("boom"));
}

/** Mounts with the upstairs bolt read as locked, and no failure yet. */
async function mountLocked() {
	positionAsync.mockResolvedValue("locked");
	const { doors } = mount();
	await flush();
	return doors;
}

/** Mounts with the upstairs bolt read as locked, then makes every later read
 *  fail, and reads fresh once. The card keeps the locked reading. */
async function mountLockedThenFail() {
	const doors = await mountLocked();
	failNext();
	doors.readFresh("upstairs");
	await flush();
	return doors;
}

/** Records the time, from `origin`, of every read from now on, each failing. */
function failingReadTimes(origin: number): number[] {
	const times: number[] = [];
	positionAsync.mockImplementation(() => {
		times.push(Date.now() - origin);
		return Promise.reject(new Error("boom"));
	});
	return times;
}

test("a failed read keeps a locked reading and is retried after 5 s", async () => {
	const doors = await mountLockedThenFail();
	expect(doors.position("upstairs")).toBe("locked");
	positionAsync.mockClear();
	await vi.advanceTimersByTimeAsync(RETRY_1_MS - 1);
	expect(positionAsync).not.toHaveBeenCalled();
	await vi.advanceTimersByTimeAsync(1);
	expect(positionAsync).toHaveBeenCalledTimes(1);
	expect(positionAsync).toHaveBeenCalledWith({ lock: "upstairs" });
});

test("a failed first read is unknown at once, and the retry that lands sets the reading", async () => {
	failNext();
	const { doors } = mount();
	await flush();
	expect(doors.position("upstairs")).toBe("unknown");
	positionAsync.mockReset();
	positionAsync.mockResolvedValue("locked");
	await vi.advanceTimersByTimeAsync(RETRY_1_MS);
	expect(positionAsync).toHaveBeenCalledWith({ lock: "upstairs" });
	expect(doors.position("upstairs")).toBe("locked");
});

test("the retries wait 5 s, 10 s and 20 s, then only the poll reads again", async () => {
	// Reads at 0 (fails), 5 s and 15 s (retries); the poll at 30 s cancels the
	// third wait, fails, and retries no more; the poll at 60 s reads again.
	const doors = await mountLocked();
	const origin = Date.now();
	const times = failingReadTimes(origin);
	doors.readFresh("upstairs");
	await vi.advanceTimersByTimeAsync(POLL_MS * 2);
	expect(times).toEqual([
		0,
		RETRY_1_MS,
		RETRY_1_MS + RETRY_2_MS,
		POLL_MS,
		POLL_MS * 2,
	]);
});

test("a success starts the back-off over", async () => {
	const doors = await mountLocked();
	const origin = Date.now();
	const times: number[] = [];
	positionAsync.mockImplementation(() => {
		times.push(Date.now() - origin);
		return times.length === 2
			? Promise.resolve("unlocked")
			: Promise.reject(new Error("boom"));
	});
	doors.readFresh("upstairs");
	await vi.advanceTimersByTimeAsync(RETRY_1_MS + 1_000);
	expect(doors.position("upstairs")).toBe("unlocked");
	doors.readFresh("upstairs");
	await vi.advanceTimersByTimeAsync(RETRY_1_MS);
	expect(times).toEqual([
		0,
		RETRY_1_MS,
		RETRY_1_MS + 1_000,
		RETRY_1_MS * 2 + 1_000,
	]);
});

test("a refusal that a retry cannot change is not retried", async () => {
	const doors = await mountLocked();
	const origin = Date.now();
	const times: number[] = [];
	positionAsync.mockImplementation(() => {
		times.push(Date.now() - origin);
		return Promise.reject(
			new ConvexError({ code: "DoorPositionNotAvailable", message: "x" })
		);
	});
	doors.readFresh("upstairs");
	await vi.advanceTimersByTimeAsync(POLL_MS);
	expect(times).toEqual([0, POLL_MS]);
});

test("a success after failures replaces an offline reading", async () => {
	positionAsync.mockResolvedValue("offline");
	const { doors } = mount();
	await flush();
	failNext();
	doors.readFresh("upstairs");
	await flush();
	expect(doors.position("upstairs")).toBe("offline");
	positionAsync.mockResolvedValue("unlocked");
	await vi.advanceTimersByTimeAsync(RETRY_1_MS);
	expect(doors.position("upstairs")).toBe("unlocked");
});

test("a refusal that says the provider failed turns an offline reading unknown", async () => {
	positionAsync.mockResolvedValue("offline");
	const { doors } = mount();
	await flush();
	positionAsync.mockRejectedValue(
		new ConvexError({ code: "DoorProviderFailed", message: "x" })
	);
	doors.readFresh("upstairs");
	await flush();
	expect(doors.position("upstairs")).toBe("unknown");
});

/** Reads take `ms` to answer, a success then or a failure. */
function answerAfter(ms: number, answer: DoorPosition | "fail") {
	positionAsync.mockImplementation(
		() =>
			new Promise<DoorPosition>((resolve, reject) => {
				setTimeout(() => {
					if (answer === "fail") reject(new Error("boom"));
					else resolve(answer);
				}, ms);
			})
	);
}

test("a locked reading expires 60 s after its success, even though failures keep coming", async () => {
	answerAfter(400, "locked");
	const { doors } = mount();
	await vi.advanceTimersByTimeAsync(400);
	expect(doors.position("upstairs")).toBe("locked");
	answerAfter(200, "fail");
	doors.readFresh("upstairs");
	// The success landed at 400 ms, so its 60 s ends at 60 400 ms.
	await vi.advanceTimersByTimeAsync(KEPT_MS - 1);
	expect(doors.position("upstairs")).toBe("locked");
	await vi.advanceTimersByTimeAsync(1);
	expect(doors.position("upstairs")).toBe("unknown");
});

test("a success clears the expiry, so a reading that landed later is not turned unknown", async () => {
	answerAfter(400, "locked");
	const { doors } = mount();
	await vi.advanceTimersByTimeAsync(400);
	answerAfter(200, "fail");
	doors.readFresh("upstairs");
	await vi.advanceTimersByTimeAsync(1_000);
	answerAfter(0, "locked");
	doors.readFresh("upstairs");
	await vi.advanceTimersByTimeAsync(KEPT_MS);
	expect(doors.position("upstairs")).toBe("locked");
});

test("an offline reading is kept through failures for as long as they last", async () => {
	positionAsync.mockResolvedValue("offline");
	const { doors } = mount();
	await flush();
	failNext();
	doors.readFresh("upstairs");
	await vi.advanceTimersByTimeAsync(120_000);
	expect(doors.position("upstairs")).toBe("offline");
});

test("a locked reading turns unknown 60 s after its last successful read", async () => {
	const doors = await mountLockedThenFail();
	await vi.advanceTimersByTimeAsync(KEPT_MS - 5_000);
	expect(doors.position("upstairs")).toBe("locked");
	await vi.advanceTimersByTimeAsync(5_000);
	expect(doors.position("upstairs")).toBe("unknown");
});

test("no retry while the tab is hidden, and a read when it becomes visible", async () => {
	const doors = await mountLockedThenFail();
	visibility = "hidden";
	positionAsync.mockClear();
	await vi.advanceTimersByTimeAsync(RETRY_1_MS * 3);
	expect(positionAsync).not.toHaveBeenCalled();
	positionAsync.mockResolvedValue("unlocked");
	visibility = "visible";
	document.dispatchEvent(new Event("visibilitychange"));
	await flush();
	expect(positionAsync).toHaveBeenCalledTimes(1);
	expect(positionAsync).toHaveBeenCalledWith({ lock: "upstairs" });
	expect(doors.position("upstairs")).toBe("unlocked");
});

test("no retry while an action holds the door; the read after the hold is the next one", async () => {
	let isHeld = false;
	positionAsync.mockResolvedValue("locked");
	const { doors } = mount(() => isHeld);
	await flush();
	failNext();
	doors.readFresh("upstairs");
	await flush();
	isHeld = true;
	positionAsync.mockClear();
	await vi.advanceTimersByTimeAsync(RETRY_1_MS);
	expect(positionAsync).not.toHaveBeenCalled();
	isHeld = false;
	positionAsync.mockResolvedValue("unlocked");
	doors.readFresh("upstairs");
	await flush();
	expect(positionAsync).toHaveBeenCalledWith({
		lock: "upstairs",
		fresh: true,
	});
	expect(doors.position("upstairs")).toBe("unlocked");
});

test("reset drops a waiting retry, and clears the reading", async () => {
	const doors = await mountLockedThenFail();
	doors.reset("upstairs");
	positionAsync.mockClear();
	positionAsync.mockResolvedValue("locked");
	await vi.advanceTimersByTimeAsync(RETRY_1_MS * 2);
	expect(positionAsync).not.toHaveBeenCalled();
	expect(doors.position("upstairs")).toBeUndefined();
});

test("disabling drops a waiting retry", async () => {
	const { doors, setEnabled } = mount();
	positionAsync.mockResolvedValue("locked");
	await flush();
	failNext();
	doors.readFresh("upstairs");
	await flush();
	setEnabled(false);
	positionAsync.mockClear();
	await vi.advanceTimersByTimeAsync(RETRY_1_MS * 2);
	expect(positionAsync).not.toHaveBeenCalled();
});

test("disposal drops a waiting retry", async () => {
	const { doors, dispose } = mount();
	positionAsync.mockResolvedValue("locked");
	await flush();
	failNext();
	doors.readFresh("upstairs");
	await flush();
	dispose();
	positionAsync.mockClear();
	await vi.advanceTimersByTimeAsync(RETRY_1_MS * 2);
	expect(positionAsync).not.toHaveBeenCalled();
});

test("a read superseded by a reset schedules no retry when it fails", async () => {
	positionAsync.mockResolvedValue("locked");
	const { doors } = mount();
	await flush();
	const late = deferredRead();
	doors.readFresh("upstairs");
	doors.reset("upstairs");
	positionAsync.mockClear();
	late.reject(new Error("boom"));
	await flush();
	await vi.advanceTimersByTimeAsync(RETRY_1_MS * 2);
	expect(positionAsync).not.toHaveBeenCalled();
	expect(doors.position("upstairs")).toBeUndefined();
});

test("Check again reads at once while a retry waits, and that retry is dropped", async () => {
	positionAsync.mockResolvedValue("locked");
	const { doors } = mount();
	await flush();
	await vi.advanceTimersByTimeAsync(RETRY_1_MS + 1_000);
	failNext();
	document.dispatchEvent(new Event("visibilitychange"));
	await flush();
	expect(doors.position("upstairs")).toBe("locked");
	positionAsync.mockClear();
	positionAsync.mockResolvedValue("unlocked");
	await vi.advanceTimersByTimeAsync(1_000);
	doors.recheck("upstairs");
	await flush();
	expect(positionAsync).toHaveBeenCalledTimes(1);
	expect(positionAsync).toHaveBeenCalledWith({
		lock: "upstairs",
		fresh: true,
	});
	expect(doors.position("upstairs")).toBe("unlocked");
	await vi.advanceTimersByTimeAsync(RETRY_1_MS * 2);
	expect(positionAsync).toHaveBeenCalledTimes(1);
});

test("a read still out when enabled turns false cannot land after re-enable", async () => {
	const [enabled, setEnabled] = createSignal(true);
	const old = pending();
	const { doors, dispose } = createRoot((dispose) => ({
		doors: createDoorPositions({ enabled, hasStatus: () => false }),
		dispose,
	}));
	mounts.push(dispose);
	expect(positionAsync).toHaveBeenCalledWith({
		lock: "upstairs",
		fresh: true,
	});
	setEnabled(false);
	expect(doors.isChecking("upstairs")).toBe(false);
	old.resolve("unlocked");
	await Promise.resolve();
	await Promise.resolve();
	expect(doors.position("upstairs")).toBeUndefined();
	pending();
	setEnabled(true);
	expect(doors.position("upstairs")).toBeUndefined();
});

test("a re-check waiting out the 5s fires nothing once disabled", async () => {
	const [enabled, setEnabled] = createSignal(true);
	positionAsync.mockResolvedValue("locked");
	const { doors, dispose } = createRoot((dispose) => ({
		doors: createDoorPositions({ enabled, hasStatus: () => false }),
		dispose,
	}));
	mounts.push(dispose);
	await vi.advanceTimersByTimeAsync(0);
	doors.recheck("upstairs");
	expect(doors.isChecking("upstairs")).toBe(true);
	setEnabled(false);
	positionAsync.mockClear();
	vi.advanceTimersByTime(10_000);
	expect(positionAsync).not.toHaveBeenCalled();
	expect(doors.isChecking("upstairs")).toBe(false);
});

test("an enabled accessor that re-runs with the same value does not re-read", () => {
	const [tick, setTick] = createSignal(0);
	positionAsync.mockResolvedValue("locked");
	const dispose = createRoot((dispose) => {
		createDoorPositions({
			enabled: () => tick() >= 0,
			hasStatus: () => false,
		});
		return dispose;
	});
	const calls = positionAsync.mock.calls.length;
	expect(calls).toBeGreaterThan(0);
	setTick(1);
	expect(positionAsync.mock.calls).toHaveLength(calls);
	dispose();
});
