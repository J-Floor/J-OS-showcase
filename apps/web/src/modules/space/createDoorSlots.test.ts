// @vitest-environment happy-dom
import { createRoot, createSignal } from "solid-js";
import {
	afterEach,
	beforeEach,
	expect,
	onTestFinished,
	test,
	vi,
} from "vitest";

import { type LockSlot } from "../../../convex/lib/doorLocks.ts";
import { wearSounds } from "../../shared/soundTokens.ts";

import { createDoorSlots } from "./createDoorSlots.ts";
import { type DoorReading } from "./doorPositions.ts";

const vibrate = vi.fn();

beforeEach(() => {
	vi.useFakeTimers();
	Object.defineProperty(navigator, "vibrate", {
		configurable: true,
		value: vibrate,
	});
});

afterEach(() => {
	vi.useRealTimers();
	Reflect.deleteProperty(navigator, "vibrate");
	vibrate.mockReset();
});

/** A slots owner whose readings and enabled flag the test drives. */
function setup() {
	const [readings, setReadings] = createSignal<
		Partial<Record<LockSlot, DoorReading>>
	>({});
	const [enabled, setEnabled] = createSignal(true);
	const readFresh = vi.fn();
	const owned = createRoot((dispose) => ({
		slots: createDoorSlots({
			reading: (slot) => readings()[slot],
			readFresh,
			enabled,
		}),
		dispose,
	}));
	return {
		...owned,
		readFresh,
		setReading(slot: LockSlot, reading: DoorReading) {
			setReadings((current) => ({ ...current, [slot]: reading }));
		},
		setEnabled,
	};
}

test("a warning result settles upstairs after 5 s and reads the bolt fresh", () => {
	const door = setup();
	door.setReading("upstairs", "locked");
	door.slots.dispatch("upstairs", { type: "press", action: "unlock" });
	door.slots.dispatch("upstairs", { type: "accepted" });
	door.slots.dispatch("upstairs", {
		type: "finished",
		tone: "warning",
		text: "Door didn't respond.",
		link: null,
		sticky: false,
		lockOffline: false,
	});
	expect(door.slots.state("upstairs")).toEqual({
		kind: "result",
		action: "unlock",
		tone: "warning",
		text: "Door didn't respond.",
		link: null,
		sticky: false,
		lockOffline: false,
	});
	vi.advanceTimersByTime(4999);
	expect(door.slots.state("upstairs").kind).toBe("result");
	expect(door.readFresh).not.toHaveBeenCalled();
	vi.advanceTimersByTime(1);
	expect(door.slots.state("upstairs")).toEqual({
		kind: "settling",
		next: "unlock",
	});
	expect(door.readFresh).toHaveBeenCalledTimes(1);
	expect(door.readFresh).toHaveBeenCalledWith("upstairs");
	expect(vibrate).toHaveBeenCalledTimes(1);
	expect(vibrate).toHaveBeenCalledWith([40]);
	door.dispose();
});

test("an error result vibrates the error pattern", () => {
	const door = setup();
	door.setReading("upstairs", "locked");
	door.slots.dispatch("upstairs", { type: "press", action: "unlock" });
	door.slots.dispatch("upstairs", {
		type: "finished",
		tone: "error",
		text: "Couldn't open the door.",
		link: null,
		sticky: false,
		lockOffline: false,
	});
	expect(vibrate).toHaveBeenCalledTimes(1);
	expect(vibrate).toHaveBeenCalledWith([40, 60, 40]);
	door.dispose();
});

test("a sticky result stays after 10 s until dismissed", () => {
	const door = setup();
	door.setReading("upstairs", "locked");
	door.slots.dispatch("upstairs", { type: "press", action: "unlock" });
	door.slots.dispatch("upstairs", {
		type: "finished",
		tone: "warning",
		text: "Join the J floor Wi-Fi.",
		link: "wifi",
		sticky: true,
		lockOffline: false,
	});
	vi.advanceTimersByTime(10_000);
	expect(door.slots.state("upstairs")).toEqual({
		kind: "result",
		action: "unlock",
		tone: "warning",
		text: "Join the J floor Wi-Fi.",
		link: "wifi",
		sticky: true,
		lockOffline: false,
	});
	door.slots.dispatch("upstairs", { type: "dismiss" });
	expect(door.slots.state("upstairs")).toEqual({
		kind: "settling",
		next: "unlock",
	});
	door.dispose();
});

test("a downstairs unlock counts its hold down, then goes back to offering unlock", () => {
	const door = setup();
	door.slots.dispatch("downstairs", { type: "press", action: "unlock" });
	door.slots.dispatch("downstairs", { type: "accepted" });
	door.slots.dispatch("downstairs", { type: "reacted", durationMs: 5000 });
	expect(door.slots.state("downstairs")).toEqual({
		kind: "open",
		durationMs: 5000,
		remainingMs: 5000,
	});
	expect(vibrate).toHaveBeenCalledTimes(1);
	expect(vibrate).toHaveBeenCalledWith([250]);
	vi.advanceTimersByTime(1000);
	expect(door.slots.state("downstairs")).toEqual({
		kind: "open",
		durationMs: 5000,
		remainingMs: 4000,
	});
	vi.advanceTimersByTime(4000);
	expect(door.slots.state("downstairs")).toEqual({
		kind: "idle",
		offer: "unlock",
	});
	expect(vibrate).toHaveBeenCalledTimes(1);
	door.dispose();
});

test("an upstairs unlock that reacted settles to lock and buzzes once", () => {
	const door = setup();
	door.setReading("upstairs", "locked");
	door.slots.dispatch("upstairs", { type: "press", action: "unlock" });
	door.slots.dispatch("upstairs", { type: "accepted" });
	door.slots.dispatch("upstairs", { type: "reacted", durationMs: 5000 });
	expect(door.slots.state("upstairs")).toEqual({
		kind: "running",
		action: "unlock",
		durationMs: 5000,
	});
	vi.advanceTimersByTime(5000);
	expect(door.slots.state("upstairs")).toEqual({
		kind: "settling",
		next: "lock",
	});
	expect(vibrate).toHaveBeenCalledTimes(1);
	expect(vibrate).toHaveBeenCalledWith([250]);
	expect(door.readFresh).toHaveBeenCalledTimes(1);
	door.dispose();
});

test("an upstairs lock that reacted settles to unlock without buzzing", () => {
	const door = setup();
	door.setReading("upstairs", "unlocked");
	door.slots.dispatch("upstairs", { type: "press", action: "lock" });
	door.slots.dispatch("upstairs", { type: "accepted" });
	door.slots.dispatch("upstairs", { type: "reacted", durationMs: 5000 });
	expect(door.slots.state("upstairs")).toEqual({
		kind: "running",
		action: "lock",
		durationMs: 5000,
	});
	vi.advanceTimersByTime(5000);
	expect(door.slots.state("upstairs")).toEqual({
		kind: "settling",
		next: "unlock",
	});
	expect(vibrate).not.toHaveBeenCalled();
	door.dispose();
});

test("a bolt reading reaches the state, and is ignored while the slot is held", () => {
	const door = setup();
	door.setReading("upstairs", "locked");
	expect(door.slots.state("upstairs")).toEqual({
		kind: "idle",
		offer: "unlock",
	});
	door.slots.dispatch("upstairs", { type: "press", action: "unlock" });
	door.setReading("upstairs", "unlocked");
	expect(door.slots.isHeld("upstairs")).toBe(true);
	expect(door.slots.state("upstairs")).toEqual({
		kind: "sending",
		action: "unlock",
	});
	door.dispose();
});

test("withdrawing door access resets every slot to its initial state", () => {
	const door = setup();
	door.setReading("upstairs", "locked");
	door.slots.dispatch("upstairs", { type: "press", action: "unlock" });
	door.slots.dispatch("downstairs", { type: "press", action: "unlock" });
	door.slots.dispatch("downstairs", { type: "accepted" });
	door.slots.dispatch("downstairs", {
		type: "finished",
		tone: "warning",
		text: "Door didn't respond.",
		link: null,
		sticky: false,
		lockOffline: false,
	});
	door.setEnabled(false);
	expect(door.slots.state("upstairs")).toEqual({ kind: "pending" });
	expect(door.slots.state("downstairs")).toEqual({
		kind: "idle",
		offer: "unlock",
	});
	expect(door.slots.isHeld("downstairs")).toBe(false);
	vi.advanceTimersByTime(5000);
	expect(door.slots.state("downstairs")).toEqual({
		kind: "idle",
		offer: "unlock",
	});
	expect(door.readFresh).not.toHaveBeenCalled();
	door.dispose();
});

test("disposing the owner stops a running hold without dispatching", () => {
	const door = setup();
	door.slots.dispatch("downstairs", { type: "press", action: "unlock" });
	door.slots.dispatch("downstairs", { type: "accepted" });
	door.slots.dispatch("downstairs", { type: "reacted", durationMs: 5000 });
	door.dispose();
	vi.advanceTimersByTime(5000);
	expect(vibrate).toHaveBeenCalledTimes(1);
	expect(door.slots.state("downstairs").kind).toBe("open");
});

test("a momentary door announces its opened door once, when the hold starts", () => {
	const door = setup();
	const heard = vi.fn();
	const off = wearSounds({ doorOpened: heard });
	onTestFinished(off);
	door.slots.dispatch("downstairs", { type: "press", action: "unlock" });
	door.slots.dispatch("downstairs", { type: "accepted" });
	door.slots.dispatch("downstairs", { type: "reacted", durationMs: 5000 });
	vi.advanceTimersByTime(1000);
	expect(heard).toHaveBeenCalledTimes(1);
	vi.advanceTimersByTime(4000);
	expect(door.slots.state("downstairs").kind).toBe("idle");
	expect(heard).toHaveBeenCalledTimes(1);
	door.dispose();
});

test("a lockable door announces its opened door once, when its unlock settles", () => {
	const door = setup();
	const heard = vi.fn();
	const off = wearSounds({ doorOpened: heard });
	onTestFinished(off);
	door.setReading("upstairs", "locked");
	door.slots.dispatch("upstairs", { type: "press", action: "unlock" });
	door.slots.dispatch("upstairs", { type: "accepted" });
	door.slots.dispatch("upstairs", { type: "reacted", durationMs: 5000 });
	expect(heard).not.toHaveBeenCalled();
	vi.advanceTimersByTime(5000);
	expect(door.slots.state("upstairs")).toEqual({
		kind: "settling",
		next: "lock",
	});
	expect(heard).toHaveBeenCalledTimes(1);
	door.dispose();
});

test("a lock announces no opened door", () => {
	const door = setup();
	const heard = vi.fn();
	const off = wearSounds({ doorOpened: heard });
	onTestFinished(off);
	door.setReading("upstairs", "unlocked");
	door.slots.dispatch("upstairs", { type: "press", action: "lock" });
	door.slots.dispatch("upstairs", { type: "accepted" });
	door.slots.dispatch("upstairs", { type: "reacted", durationMs: 5000 });
	vi.advanceTimersByTime(5000);
	expect(door.slots.state("upstairs")).toEqual({
		kind: "settling",
		next: "unlock",
	});
	expect(heard).not.toHaveBeenCalled();
	door.dispose();
});

test("a tap still waiting, and an error or a warning result, announce no opened door", () => {
	const door = setup();
	const heard = vi.fn();
	const off = wearSounds({ doorOpened: heard });
	onTestFinished(off);
	door.setReading("upstairs", "locked");
	door.slots.dispatch("upstairs", { type: "press", action: "unlock" });
	door.slots.dispatch("upstairs", { type: "accepted" });
	expect(heard).not.toHaveBeenCalled();
	door.slots.dispatch("upstairs", {
		type: "finished",
		tone: "error",
		text: "Couldn't open the door.",
		link: null,
		sticky: false,
		lockOffline: false,
	});
	vi.advanceTimersByTime(5000);
	door.slots.dispatch("downstairs", { type: "press", action: "unlock" });
	door.slots.dispatch("downstairs", {
		type: "finished",
		tone: "warning",
		text: "Door didn't respond.",
		link: null,
		sticky: false,
		lockOffline: false,
	});
	expect(heard).not.toHaveBeenCalled();
	door.dispose();
});

test("a throwing sound leaves a momentary door's open state and its countdown timers as they are", () => {
	const door = setup();
	const off = wearSounds({
		doorOpened: () => {
			throw new Error("sound failed");
		},
	});
	onTestFinished(off);
	door.slots.dispatch("downstairs", { type: "press", action: "unlock" });
	door.slots.dispatch("downstairs", { type: "accepted" });
	door.slots.dispatch("downstairs", { type: "reacted", durationMs: 5000 });
	expect(door.slots.state("downstairs")).toEqual({
		kind: "open",
		durationMs: 5000,
		remainingMs: 5000,
	});
	vi.advanceTimersByTime(1000);
	expect(door.slots.state("downstairs")).toEqual({
		kind: "open",
		durationMs: 5000,
		remainingMs: 4000,
	});
	vi.advanceTimersByTime(4000);
	expect(door.slots.state("downstairs")).toEqual({
		kind: "idle",
		offer: "unlock",
	});
	door.dispose();
});

test("a throwing sound leaves a lockable door's settling and its read as they are", () => {
	const door = setup();
	const off = wearSounds({
		doorOpened: () => {
			throw new Error("sound failed");
		},
	});
	onTestFinished(off);
	door.setReading("upstairs", "locked");
	door.slots.dispatch("upstairs", { type: "press", action: "unlock" });
	door.slots.dispatch("upstairs", { type: "accepted" });
	door.slots.dispatch("upstairs", { type: "reacted", durationMs: 5000 });
	vi.advanceTimersByTime(5000);
	expect(door.slots.state("upstairs")).toEqual({
		kind: "settling",
		next: "lock",
	});
	expect(door.readFresh).toHaveBeenCalledWith("upstairs");
	door.dispose();
});
