import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { deferred } from "../../test-stubs/deferred.ts";

import {
	checkForUpdateNow,
	isUpdating,
	setUpdatingForTest,
	startPwaUpdateChecks,
	startReloadOnUpdate,
	UPDATE_OVERLAY_TIMEOUT_MS,
	updateProgress,
} from "./pwaUpdates.ts";
import { markUpdateBoot } from "./updateBoot.ts";

/** A fake `document`: a real EventTarget (so `dispatchEvent` behaves exactly
 * like the DOM) plus a mutable `visibilityState`, avoiding jsdom entirely so
 * this test runs under the default edge-runtime environment. */
function createFakeDoc(
	visibilityState: DocumentVisibilityState = "visible"
): EventTarget & { visibilityState: DocumentVisibilityState } {
	return Object.assign(new EventTarget(), { visibilityState });
}

/** A promise the test settles by hand. */
function createFakeRegistration(): {
	registration: ServiceWorkerRegistration;
	update: ReturnType<typeof vi.fn>;
} {
	const update = vi.fn().mockResolvedValue(undefined);
	return {
		registration: {
			update,
			installing: null,
		} as unknown as ServiceWorkerRegistration,
		update,
	};
}

describe("startPwaUpdateChecks", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("calls update when the page becomes visible, not when it becomes hidden", () => {
		const { registration, update } = createFakeRegistration();
		const doc = createFakeDoc("visible");
		startPwaUpdateChecks(registration, { doc, isOnline: () => true });

		doc.visibilityState = "hidden";
		doc.dispatchEvent(new Event("visibilitychange"));
		expect(update).not.toHaveBeenCalled();

		doc.visibilityState = "visible";
		doc.dispatchEvent(new Event("visibilitychange"));
		expect(update).toHaveBeenCalledTimes(1);
	});

	it("calls update on the 60-minute interval", () => {
		const { registration, update } = createFakeRegistration();
		const doc = createFakeDoc("visible");
		startPwaUpdateChecks(registration, { doc, isOnline: () => true });

		vi.advanceTimersByTime(59 * 60 * 1000);
		expect(update).not.toHaveBeenCalled();

		vi.advanceTimersByTime(1 * 60 * 1000);
		expect(update).toHaveBeenCalledTimes(1);

		vi.advanceTimersByTime(60 * 60 * 1000);
		expect(update).toHaveBeenCalledTimes(2);
	});

	it("does nothing while offline, on both the visibility trigger and the interval, then resumes once back online", () => {
		const { registration, update } = createFakeRegistration();
		const doc = createFakeDoc("visible");
		// A mutable flag, not a constant `() => false`: the check must be
		// re-evaluated on each trigger, not just skipped once at setup.
		let isOnline = false;
		startPwaUpdateChecks(registration, { doc, isOnline: () => isOnline });

		doc.dispatchEvent(new Event("visibilitychange"));
		vi.advanceTimersByTime(60 * 60 * 1000);
		expect(update).not.toHaveBeenCalled();

		isOnline = true;
		doc.dispatchEvent(new Event("visibilitychange"));
		expect(update).toHaveBeenCalledTimes(1);
	});

	it("cleanup removes the visibility listener and clears the interval", () => {
		const { registration, update } = createFakeRegistration();
		const doc = createFakeDoc("visible");
		const addSpy = vi.spyOn(doc, "addEventListener");
		const removeSpy = vi.spyOn(doc, "removeEventListener");

		const cleanup = startPwaUpdateChecks(registration, {
			doc,
			isOnline: () => true,
		});
		cleanup();

		expect(removeSpy).toHaveBeenCalledTimes(1);
		// Same listener reference that was registered, not just any function.
		expect(removeSpy.mock.calls[0][1]).toBe(addSpy.mock.calls[0][1]);

		doc.dispatchEvent(new Event("visibilitychange"));
		vi.advanceTimersByTime(60 * 60 * 1000);
		expect(update).not.toHaveBeenCalled();
	});

	it("does nothing and returns a no-op cleanup when registration is undefined", () => {
		const doc = createFakeDoc("visible");
		const addSpy = vi.spyOn(doc, "addEventListener");

		const cleanup = startPwaUpdateChecks(undefined, {
			doc,
			isOnline: () => true,
		});

		expect(addSpy).not.toHaveBeenCalled();
		expect(() => {
			cleanup();
		}).not.toThrow();
	});
});

function createFakeContainer(hasController: boolean) {
	return Object.assign(new EventTarget(), {
		controller: hasController ? {} : null,
	});
}

function createFakeWatchedRegistration(isInstalling: boolean) {
	return Object.assign(new EventTarget(), {
		installing: isInstalling ? {} : null,
	}) as unknown as ServiceWorkerRegistration;
}

vi.mock("./updateBoot.ts", () => ({ markUpdateBoot: vi.fn() }));
function setupHold(hasController = true) {
	const container = createFakeContainer(hasController);
	const channel = createFakeChannel();
	const doc = createFakeDoc();
	const reload = vi.fn();
	vi.stubGlobal("requestAnimationFrame", (callback: () => void) =>
		setTimeout(callback, 16)
	);
	vi.stubGlobal("cancelAnimationFrame", clearTimeout);
	const { watch, onNeedReload, onLogoComplete } = startReloadOnUpdate({
		container,
		channel,
		doc,
		reload,
	});
	return {
		onLogoComplete,
		watch,
		activate: () => container.dispatchEvent(new Event("controllerchange")),
		container,
		channel,
		doc,
		reload,
		onNeedReload,
	};
}
describe("startReloadOnUpdate", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		setUpdatingForTest(false);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.clearAllMocks();
		vi.useRealTimers();
	});

	it.each(["workbox", "controller"])(
		"holds from the full frame and reloads once via %s",
		(source) => {
			const {
				onLogoComplete,
				activate,
				reload,
				container,
				onNeedReload,
				channel,
			} = setupHold();
			if (source === "workbox") onNeedReload();
			else activate();
			expect(isUpdating()).toBe(true);
			expect(updateProgress()).toEqual({ done: 1, total: 1 });
			vi.advanceTimersByTime(1500);
			expect(reload).not.toHaveBeenCalled();
			onLogoComplete();
			vi.advanceTimersByTime(16 + 199);
			expect(reload).not.toHaveBeenCalled();
			expect(markUpdateBoot).not.toHaveBeenCalled();
			container.dispatchEvent(new Event("controllerchange"));
			onNeedReload();
			channel.send({ type: "precache-progress", done: 1, total: 2 });
			vi.advanceTimersByTime(1);
			expect(markUpdateBoot).toHaveBeenCalledBefore(reload);
			onNeedReload();
			vi.advanceTimersByTime(UPDATE_OVERLAY_TIMEOUT_MS);
			expect(reload).toHaveBeenCalledTimes(1);
			expect(isUpdating()).toBe(true);
			expect(updateProgress()).toEqual({ done: 1, total: 1 });
		}
	);

	it("credits the entire completed hold before activation", () => {
		const { onLogoComplete, channel, activate, reload } = setupHold();
		channel.send({ type: "precache-progress", done: 0, total: 0 });
		onLogoComplete();
		vi.advanceTimersByTime(1200);
		expect(reload).not.toHaveBeenCalled();
		activate();
		expect(reload).toHaveBeenCalledTimes(1);
	});

	it("pauses the hold while hidden and cancels the stall timeout on activation", () => {
		const { onLogoComplete, channel, activate, reload, doc } = setupHold();
		channel.send({ type: "precache-progress", done: 1, total: 3 });
		activate();
		expect(updateProgress()).toEqual({ done: 3, total: 3 });
		onLogoComplete();
		vi.advanceTimersByTime(16 + 100);
		doc.visibilityState = "hidden";
		doc.dispatchEvent(new Event("visibilitychange"));
		vi.advanceTimersByTime(UPDATE_OVERLAY_TIMEOUT_MS);
		expect(isUpdating()).toBe(true);
		doc.visibilityState = "visible";
		doc.dispatchEvent(new Event("visibilitychange"));
		vi.advanceTimersByTime(16 + 99);
		expect(reload).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(reload).toHaveBeenCalledTimes(1);
	});

	it("drops the completed hold on a stall and waits for a new frame on late activation", () => {
		const { onLogoComplete, channel, activate, reload, doc } = setupHold();
		const remove = vi.spyOn(doc, "removeEventListener");
		channel.send({ type: "precache-progress", done: 1, total: 1 });
		onLogoComplete();
		vi.advanceTimersByTime(UPDATE_OVERLAY_TIMEOUT_MS);
		expect(isUpdating()).toBe(false);
		onLogoComplete();
		expect(remove).toHaveBeenCalledTimes(1);
		doc.visibilityState = "hidden";
		activate();
		vi.advanceTimersByTime(UPDATE_OVERLAY_TIMEOUT_MS);
		expect(reload).not.toHaveBeenCalled();
		doc.visibilityState = "visible";
		doc.dispatchEvent(new Event("visibilitychange"));
		vi.advanceTimersByTime(1500);
		expect(reload).not.toHaveBeenCalled();
		onLogoComplete();
		vi.advanceTimersByTime(16 + 199);
		expect(reload).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(reload).toHaveBeenCalledTimes(1);
		expect(remove).toHaveBeenCalledTimes(2);
	});

	it("ignores first installation and claim but follows the next deploy in the same tab", () => {
		const {
			onLogoComplete,
			watch,
			container,
			channel,
			reload,
			activate,
			onNeedReload,
		} = setupHold(false);
		const registration = createFakeWatchedRegistration(true);
		watch(registration);
		channel.send({ type: "precache-progress", done: 1, total: 1 });
		expect(isUpdating()).toBe(false);
		container.controller = {};
		activate();
		onNeedReload();
		vi.advanceTimersByTime(1000);
		expect(isUpdating()).toBe(false);
		expect(reload).not.toHaveBeenCalled();
		registration.dispatchEvent(new Event("updatefound"));
		expect(isUpdating()).toBe(true);
		channel.send({ type: "precache-progress", done: 1, total: 2 });
		expect(updateProgress()).toEqual({ done: 1, total: 2 });
		container.controller = {};
		activate();
		onLogoComplete();
		vi.advanceTimersByTime(16 + 200);
		expect(reload).toHaveBeenCalledTimes(1);
	});

	it("does not reload on a first install", () => {
		const container = createFakeContainer(false);
		const reload = vi.fn();
		const { onNeedReload } = startReloadOnUpdate({
			container,
			channel: null,
			reload,
		});
		onNeedReload();
		expect(isUpdating()).toBe(false);
		container.dispatchEvent(new Event("controllerchange"));

		expect(reload).not.toHaveBeenCalled();
	});

	it("does nothing without service-worker support", () => {
		const { watch } = startReloadOnUpdate({
			container: null,
			channel: null,
			reload: vi.fn(),
		});
		watch(createFakeWatchedRegistration(true));
		expect(isUpdating()).toBe(false);
	});

	it("shows the overlay when a worker is already installing at registration", () => {
		const { watch } = startReloadOnUpdate({
			container: createFakeContainer(true),
			channel: null,
			reload: vi.fn(),
		});

		watch(createFakeWatchedRegistration(true));

		expect(isUpdating()).toBe(true);
	});

	it("shows the overlay on a later updatefound", () => {
		const { watch } = startReloadOnUpdate({
			container: createFakeContainer(true),
			channel: null,
			reload: vi.fn(),
		});
		const registration = createFakeWatchedRegistration(false);

		watch(registration);
		expect(isUpdating()).toBe(false);

		registration.dispatchEvent(new Event("updatefound"));
		expect(isUpdating()).toBe(true);
	});

	it("never shows the overlay on a first install", () => {
		const { watch } = startReloadOnUpdate({
			container: createFakeContainer(false),
			channel: null,
			reload: vi.fn(),
		});
		const registration = createFakeWatchedRegistration(true);

		watch(registration);
		registration.dispatchEvent(new Event("updatefound"));

		expect(isUpdating()).toBe(false);
	});

	it("hides the overlay if no reload comes within the timeout", () => {
		const { watch } = startReloadOnUpdate({
			container: createFakeContainer(true),
			channel: null,
			reload: vi.fn(),
		});
		watch(createFakeWatchedRegistration(true));

		vi.advanceTimersByTime(UPDATE_OVERLAY_TIMEOUT_MS - 1);
		expect(isUpdating()).toBe(true);

		vi.advanceTimersByTime(1);
		expect(isUpdating()).toBe(false);
	});

	it("ignores an undefined registration", () => {
		const { watch } = startReloadOnUpdate({
			container: createFakeContainer(true),
			channel: null,
			reload: vi.fn(),
		});
		expect(() => {
			watch(undefined);
		}).not.toThrow();
		expect(isUpdating()).toBe(false);
	});
});

describe("checkForUpdateNow", () => {
	it("calls update on the registration startPwaUpdateChecks received", () => {
		const { registration, update } = createFakeRegistration();
		const stop = startPwaUpdateChecks(registration, {
			doc: createFakeDoc(),
			isOnline: () => true,
		});
		void checkForUpdateNow();
		expect(update).toHaveBeenCalledTimes(1);
		stop();
	});

	it("does nothing while offline", () => {
		const { registration, update } = createFakeRegistration();
		const stop = startPwaUpdateChecks(registration, {
			doc: createFakeDoc(),
			isOnline: () => false,
		});
		void checkForUpdateNow();
		expect(update).not.toHaveBeenCalled();
		stop();
	});

	it("does nothing after cleanup", () => {
		const { registration, update } = createFakeRegistration();
		const stop = startPwaUpdateChecks(registration, {
			doc: createFakeDoc(),
			isOnline: () => true,
		});
		stop();
		void checkForUpdateNow();
		expect(update).not.toHaveBeenCalled();
	});

	it("drops an earlier registration when called with none", () => {
		const { registration, update } = createFakeRegistration();
		startPwaUpdateChecks(registration, {
			doc: createFakeDoc(),
			isOnline: () => true,
		});
		startPwaUpdateChecks(undefined);
		void checkForUpdateNow();
		expect(update).not.toHaveBeenCalled();
	});

	it("swallows a rejected update, and resolves", async () => {
		const { registration, update } = createFakeRegistration();
		update.mockRejectedValueOnce(new Error("offline race"));
		const stop = startPwaUpdateChecks(registration, {
			doc: createFakeDoc(),
			isOnline: () => true,
		});
		await expect(checkForUpdateNow()).resolves.toBe(false);
		expect(update).toHaveBeenCalledTimes(1);
		stop();
	});

	it("reports an installing worker before updatefound fires", async () => {
		const { registration, update } = createFakeRegistration();
		const check = deferred();
		update.mockReturnValueOnce(check.promise);
		const stop = startPwaUpdateChecks(registration, {
			doc: createFakeDoc(),
			isOnline: () => true,
		});
		const pending = checkForUpdateNow();
		Object.assign(registration, { installing: {} });
		check.settle();
		await expect(pending).resolves.toBe(true);
		stop();
	});

	it("resolves only once the update check settles", async () => {
		const { registration, update } = createFakeRegistration();
		const check = deferred();
		update.mockReturnValueOnce(check.promise);
		const stop = startPwaUpdateChecks(registration, {
			doc: createFakeDoc(),
			isOnline: () => true,
		});
		let isResolved = false;
		const pending = checkForUpdateNow().then(() => {
			isResolved = true;
		});
		await Promise.resolve();
		expect(isResolved).toBe(false);
		check.settle();
		await pending;
		expect(isResolved).toBe(true);
		stop();
	});

	it("resolves at once with no registration", async () => {
		startPwaUpdateChecks(undefined);
		await expect(checkForUpdateNow()).resolves.toBe(false);
	});

	it("resolves at once while offline, without calling update", async () => {
		const { registration, update } = createFakeRegistration();
		const stop = startPwaUpdateChecks(registration, {
			doc: createFakeDoc(),
			isOnline: () => false,
		});
		await expect(checkForUpdateNow()).resolves.toBe(false);
		expect(update).not.toHaveBeenCalled();
		stop();
	});
});

function createFakeChannel(): EventTarget & {
	send: (data: unknown) => void;
} {
	const target = new EventTarget();
	return Object.assign(target, {
		send: (data: unknown) =>
			target.dispatchEvent(new MessageEvent("message", { data })),
	});
}

describe("update progress", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		setUpdatingForTest(false);
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("exposes each progress message and shows the overlay", () => {
		const channel = createFakeChannel();
		startReloadOnUpdate({
			container: createFakeContainer(true),
			channel,
			reload: vi.fn(),
		});
		channel.send({ type: "precache-progress", done: 1, total: 4 });
		expect(updateProgress()).toEqual({ done: 1, total: 4 });
		expect(isUpdating()).toBe(true);
	});

	it("ignores malformed messages", () => {
		const channel = createFakeChannel();
		startReloadOnUpdate({
			container: createFakeContainer(true),
			channel,
			reload: vi.fn(),
		});
		channel.send({ type: "precache-progress", done: 5, total: 4 });
		expect(updateProgress()).toBeUndefined();
		expect(isUpdating()).toBe(false);
	});

	it("keeps the overlay while progress keeps arriving, and hides it after a stall", () => {
		const channel = createFakeChannel();
		startReloadOnUpdate({
			container: createFakeContainer(true),
			channel,
			reload: vi.fn(),
		});
		channel.send({ type: "precache-progress", done: 0, total: 9 });
		for (let done = 1; done <= 3; done++) {
			vi.advanceTimersByTime(UPDATE_OVERLAY_TIMEOUT_MS - 1);
			channel.send({ type: "precache-progress", done, total: 9 });
		}
		expect(isUpdating()).toBe(true);
		vi.advanceTimersByTime(UPDATE_OVERLAY_TIMEOUT_MS);
		expect(isUpdating()).toBe(false);
		expect(updateProgress()).toBeUndefined();
	});

	it("does not listen on a first install (no controller)", () => {
		const channel = createFakeChannel();
		startReloadOnUpdate({
			container: createFakeContainer(false),
			channel,
			reload: vi.fn(),
		});
		channel.send({ type: "precache-progress", done: 1, total: 4 });
		expect(updateProgress()).toBeUndefined();
	});

	it("shows the overlay on a progress message before updatefound", () => {
		const channel = createFakeChannel();
		const { watch } = startReloadOnUpdate({
			container: createFakeContainer(true),
			channel,
			reload: vi.fn(),
		});
		const registration = createFakeWatchedRegistration(false);
		watch(registration);
		expect(isUpdating()).toBe(false);

		channel.send({ type: "precache-progress", done: 0, total: 3 });
		expect(isUpdating()).toBe(true);
	});

	it("restarts the stall timer on updatefound", () => {
		const { watch } = startReloadOnUpdate({
			container: createFakeContainer(true),
			channel: null,
			reload: vi.fn(),
		});
		const registration = createFakeWatchedRegistration(false);
		watch(registration);
		registration.dispatchEvent(new Event("updatefound"));

		vi.advanceTimersByTime(UPDATE_OVERLAY_TIMEOUT_MS - 1);
		registration.dispatchEvent(new Event("updatefound"));
		vi.advanceTimersByTime(UPDATE_OVERLAY_TIMEOUT_MS - 1);
		expect(isUpdating()).toBe(true);

		vi.advanceTimersByTime(1);
		expect(isUpdating()).toBe(false);
	});
});
