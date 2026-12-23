import { machine } from "@j-os/machine";

export type BootHintState =
	| { kind: "progressing" }
	| { kind: "stalled" }
	| { kind: "slow" }
	| { kind: "offline" };

export type BootHintEvent =
	| { type: "progressed" }
	| { type: "waited" }
	| { type: "wentOffline" }
	| { type: "cameOnline" };

const STALLED_AFTER_MS = 2000;
const SLOW_AFTER_STALLED_MS = 6000;

/** How long a state lasts without progress; undefined when it has no end. */
export function waitOf(state: BootHintState): number | undefined {
	if (state.kind === "progressing") return STALLED_AFTER_MS;
	if (state.kind === "stalled") return SLOW_AFTER_STALLED_MS;
	return undefined;
}

// A new object each time: progress while progressing restarts the wait.
export function progressing(): BootHintState {
	return { kind: "progressing" };
}

export function offline(): BootHintState {
	return { kind: "offline" };
}

const bootHintMachine = machine<BootHintState, BootHintEvent>({
	name: "boot hint",
})
	.groups({ online: ["progressing", "stalled", "slow"] })
	.on({
		online: {
			progressed: progressing,
			waited: "ignore",
			wentOffline: offline,
			cameOnline: "ignore",
		},
		progressing: { waited: () => ({ kind: "stalled" }) },
		stalled: { waited: () => ({ kind: "slow" }) },
		offline: {
			progressed: "ignore",
			waited: "ignore",
			wentOffline: "ignore",
			cameOnline: progressing,
		},
	});

export const transitionBootHint = bootHintMachine.transition;
