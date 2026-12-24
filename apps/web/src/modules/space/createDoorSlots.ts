import { createEffect, createSignal, on, onCleanup, untrack } from "solid-js";

import {
	LOCK_CAPABILITIES,
	canLock,
	type LockSlot,
} from "../../../convex/lib/doorLocks.ts";
import { LOCK_SLOTS } from "../../shared/doors/lockSlots.ts";
import { playSound } from "../../shared/soundTokens.ts";

import { HAPTICS, vibrate } from "./doorHaptics.ts";
import { type DoorReading } from "./doorPositions.ts";
import {
	type DoorTraits,
	type SlotEvent,
	type SlotState,
	initialState,
	isHeld,
	transition,
} from "./doorSlotMachine.ts";

const RESULT_MS = 5000;
const COUNTDOWN_TICK_MS = 1000;

type Scheduler = {
	after: (ms: number, run: () => void) => void;
	repeat: (ms: number, run: () => void) => void;
};

/** The timers each slot's current state started. They stop when the slot
 *  leaves that state. */
function createSlotTimers() {
	const stops = new Map<LockSlot, () => void>();
	return {
		/** Stops `slot`'s timers, then runs `start` to schedule the ones the
		 *  state it enters needs. */
		restart(slot: LockSlot, start: (scheduler: Scheduler) => void) {
			stops.get(slot)?.();
			const cleanups: (() => void)[] = [];
			start({
				after(ms, run) {
					const timer = setTimeout(run, ms);
					cleanups.push(() => {
						clearTimeout(timer);
					});
				},
				repeat(ms, run) {
					const interval = setInterval(run, ms);
					cleanups.push(() => {
						clearInterval(interval);
					});
				},
			});
			stops.set(slot, () => {
				for (const stop of cleanups) stop();
			});
		},
		stopAll() {
			for (const stop of stops.values()) stop();
			stops.clear();
		},
	};
}

type EntryEffects = {
	elapse: () => void;
	tick: (remainingMs: number) => void;
	readFresh: () => void;
};

/** The effects of entering `next` from `current`: the buzz, the timers that
 *  end the state, and the read a settling door asks for. */
function runEntry(
	next: SlotState,
	current: SlotState,
	scheduler: Scheduler,
	effects: EntryEffects
) {
	switch (next.kind) {
		case "result":
			if (next.tone !== "neutral") vibrate(HAPTICS[next.tone]);
			if (!next.sticky) scheduler.after(RESULT_MS, effects.elapse);
			break;
		case "running":
			scheduler.after(next.durationMs, effects.elapse);
			break;
		case "open": {
			vibrate(HAPTICS.success);
			let remainingMs = next.durationMs;
			scheduler.repeat(COUNTDOWN_TICK_MS, () => {
				remainingMs = Math.max(0, remainingMs - COUNTDOWN_TICK_MS);
				effects.tick(remainingMs);
			});
			scheduler.after(next.durationMs, effects.elapse);
			playSound("doorOpened");
			break;
		}
		case "settling":
			effects.readFresh();
			if (current.kind === "running" && current.action === "unlock") {
				vibrate(HAPTICS.success);
				playSound("doorOpened");
			}
			break;
		default:
			break;
	}
}

function traitsOf(slot: LockSlot): DoorTraits {
	return {
		canLock: canLock(slot),
		momentary: LOCK_CAPABILITIES[slot].momentary,
	};
}

function createCell(slot: LockSlot) {
	const [state, setState] = createSignal<SlotState>(
		initialState(traitsOf(slot))
	);
	return { state, setState };
}

/**
 * Every door's slot as a signal of its state machine state (`doorSlotMachine`).
 * Effects run on entering a state, not on each event that keeps it: a tick
 * re-enters `open` with a new object, and restarting its timers there would
 * stop `elapsed` from ever firing.
 */
export function createDoorSlots(options: {
	/** The reading each lockable door's bolt last gave. */
	reading: (slot: LockSlot) => DoorReading | undefined;
	/** Called on entering `settling`: start a fresh read of that bolt. */
	readFresh: (slot: LockSlot) => void;
	/** False while door access is withdrawn: every slot goes back to its
	 *  initial state. */
	enabled: () => boolean;
}) {
	let isDisposed = false;
	const timers = createSlotTimers();
	const cells: Record<LockSlot, ReturnType<typeof createCell>> = {
		downstairs: createCell("downstairs"),
		upstairs: createCell("upstairs"),
	};

	/** Runs under `untrack`: an effect that dispatches must not subscribe to
	 *  the slot's state it reads here. */
	function dispatch(slot: LockSlot, event: SlotEvent) {
		untrack(() => {
			if (isDisposed) return;
			const { state, setState } = cells[slot];
			const current = state();
			const next = transition(current, event, traitsOf(slot));
			if (next === current) return;
			setState(() => next);
			if (current.kind !== next.kind)
				timers.restart(slot, (scheduler) => {
					runEntry(next, current, scheduler, {
						elapse: () => {
							dispatch(slot, { type: "elapsed" });
						},
						tick: (remainingMs) => {
							dispatch(slot, { type: "tick", remainingMs });
						},
						readFresh: () => {
							options.readFresh(slot);
						},
					});
				});
		});
	}

	for (const { slot } of LOCK_SLOTS)
		if (canLock(slot))
			createEffect(
				on(
					() => options.reading(slot),
					(reading) => {
						dispatch(slot, { type: "reading", reading });
					}
				)
			);

	createEffect(
		on(options.enabled, (isOn) => {
			if (isOn) return;
			for (const { slot } of LOCK_SLOTS)
				dispatch(slot, { type: "disable" });
		})
	);

	onCleanup(() => {
		isDisposed = true;
		timers.stopAll();
	});

	return {
		state: (slot: LockSlot): SlotState => cells[slot].state(),
		dispatch,
		isHeld: (slot: LockSlot): boolean => isHeld(cells[slot].state()),
	};
}

export type DoorSlots = ReturnType<typeof createDoorSlots>;
