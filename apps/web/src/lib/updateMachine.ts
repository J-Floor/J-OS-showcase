import { machine } from "@j-os/machine";

import { LOGO_HOLD_MS } from "./logoTiming.ts";
import type { UpdateProgress } from "./updateProgress.ts";

export type UpdateState =
	| { kind: "idle" }
	| { kind: "growing" | "activated"; progress: UpdateProgress }
	| { kind: "updating"; progress: UpdateProgress | undefined }
	| {
			kind: "complete" | "pending";
			progress: UpdateProgress;
			elapsed: number;
			since: number | null;
	  }
	| { kind: "reloading"; progress: UpdateProgress };

export type UpdateEvent =
	| { type: "start" | "timeout" | "logoComplete" }
	| { type: "progress"; progress: UpdateProgress }
	| { type: "activate" | "frame" | "tabHidden" | "expiry"; now: number };

type Hold = Extract<UpdateState, { kind: "complete" | "pending" }>;
type Download = Extract<UpdateState, { kind: "idle" | "updating" }>;
type Grow = Extract<UpdateState, { kind: "growing" | "activated" }>;

export function remainingHold(state: Hold, now: number): number {
	const visible = state.since === null ? 0 : now - state.since;
	return LOGO_HOLD_MS - Math.min(LOGO_HOLD_MS, state.elapsed + visible);
}

function toIdle(): UpdateState {
	return { kind: "idle" };
}

/** How far the download got, when any of it arrived. */
function progressOf(state: Download): UpdateProgress | undefined {
	return state.kind === "idle" ? undefined : state.progress;
}

function startDownload(state: Download): UpdateState {
	const current = progressOf(state);
	return { kind: "updating", progress: current };
}

function progressDownload(progress: UpdateProgress): UpdateState {
	return progress.done === progress.total
		? { kind: "growing", progress }
		: { kind: "updating", progress };
}

function activateDownload(state: Download): UpdateState {
	const current = progressOf(state);
	const total = current?.total ?? 1;
	return {
		kind: "activated",
		progress: { done: total, total },
	};
}

function growActivate(state: Grow): UpdateState {
	return { ...state, kind: "activated" };
}

function growComplete(state: Grow): UpdateState {
	return {
		kind: state.kind === "activated" ? "pending" : "complete",
		progress: state.progress,
		elapsed: 0,
		since: null,
	};
}

function markVisible(state: Hold, now: number): UpdateState {
	return state.since === null ? { ...state, since: now } : state;
}

function hideTab(state: Hold, now: number): UpdateState {
	return state.since === null
		? state
		: {
				...state,
				elapsed: LOGO_HOLD_MS - remainingHold(state, now),
				since: null,
			};
}

function activate(state: Hold, now: number): UpdateState {
	if (state.since !== null && remainingHold(state, now) === 0)
		return { kind: "reloading", progress: state.progress };
	return { ...state, kind: "pending" };
}

const updateMachine = machine<UpdateState, UpdateEvent>({ name: "app update" })
	.groups({
		download: ["idle", "updating"],
		grow: ["growing", "activated"],
		hold: ["complete", "pending"],
	})
	.on({
		reloading: "ignore",
		download: {
			start: startDownload,
			progress: (_state, event) => progressDownload(event.progress),
			activate: activateDownload,
			timeout: toIdle,
			logoComplete: "ignore",
			frame: "ignore",
			tabHidden: "ignore",
			expiry: "ignore",
		},
		grow: {
			start: "ignore",
			progress: "ignore",
			activate: growActivate,
			timeout: toIdle,
			logoComplete: growComplete,
			frame: "ignore",
			tabHidden: "ignore",
			expiry: "ignore",
		},
		activated: { activate: "ignore", timeout: "ignore" },
		hold: {
			start: "ignore",
			progress: "ignore",
			activate: (state, event) => activate(state, event.now),
			timeout: toIdle,
			logoComplete: "ignore",
			frame: (state, event) => markVisible(state, event.now),
			tabHidden: (state, event) => hideTab(state, event.now),
			expiry: (state, event) => activate(state, event.now),
		},
		complete: { expiry: "ignore" },
		pending: { activate: "ignore", timeout: "ignore" },
	});

export const transitionUpdate = updateMachine.transition;
