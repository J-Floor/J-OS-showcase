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

export function remainingHold(state: Hold, now: number): number {
	const visible = state.since === null ? 0 : now - state.since;
	return LOGO_HOLD_MS - Math.min(LOGO_HOLD_MS, state.elapsed + visible);
}

export function transitionUpdate(
	state: UpdateState,
	event: UpdateEvent
): UpdateState {
	if (state.kind === "reloading") return state;
	if (event.type === "timeout")
		return state.kind === "pending" || state.kind === "activated"
			? state
			: { kind: "idle" };
	if (state.kind === "idle" || state.kind === "updating")
		return download(state, event);
	if ("elapsed" in state) return hold(state, event);
	return grow(state, event);
}

function grow(
	state: Extract<UpdateState, { kind: "growing" | "activated" }>,
	event: UpdateEvent
): UpdateState {
	if (event.type === "activate" && state.kind === "growing")
		return { ...state, kind: "activated" };
	if (event.type === "logoComplete")
		return {
			kind: state.kind === "activated" ? "pending" : "complete",
			progress: state.progress,
			elapsed: 0,
			since: null,
		};
	return state;
}

function download(
	state: Extract<UpdateState, { kind: "idle" | "updating" }>,
	event: UpdateEvent
): UpdateState {
	const current = state.kind === "idle" ? undefined : state.progress;
	if (event.type === "start") return { kind: "updating", progress: current };
	if (event.type === "progress") {
		const { progress } = event;
		return progress.done === progress.total
			? { kind: "growing", progress }
			: { kind: "updating", progress };
	}
	if (event.type === "activate") {
		const total = current?.total ?? 1;
		return {
			kind: "activated",
			progress: { done: total, total },
		};
	}
	return state;
}

function hold(state: Hold, event: UpdateEvent): UpdateState {
	if (event.type === "frame" && state.since === null)
		return { ...state, since: event.now };
	if (event.type === "tabHidden" && state.since !== null)
		return {
			...state,
			elapsed: LOGO_HOLD_MS - remainingHold(state, event.now),
			since: null,
		};
	if (
		(event.type === "activate" && state.kind === "complete") ||
		(event.type === "expiry" && state.kind === "pending")
	) {
		return activate(state, event.now);
	}
	return state;
}
function activate(state: Hold, now: number): UpdateState {
	if (state.since !== null && remainingHold(state, now) === 0)
		return { kind: "reloading", progress: state.progress };
	return { ...state, kind: "pending" };
}
