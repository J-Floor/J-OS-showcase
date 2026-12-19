import { machine } from "@j-os/machine";

const CUBIC_DEGREE = 3;
const DURATION_MS = 700;
const EASE_OUT_X = 0.58;
const SEARCH_STEPS = 30;

type Reveal =
	| { kind: "advancing"; progress: number; target: number; elapsedMs: number }
	| { kind: "paused"; progress: number; target: number; elapsedMs: number }
	| { kind: "complete"; progress: 1; target: 1; elapsedMs: number };

type RevealEvent =
	| { type: "target"; value: number; reducedMotion?: boolean }
	| { type: "frame"; elapsedMs: number };

export const initialReveal: Reveal = {
	kind: "paused",
	progress: 0,
	target: 0,
	elapsedMs: 0,
};

// CSS ease-out is a parametric cubic with controls (0,0) and (.58,1).
// Solve x for a frame, or y to stop the clock exactly at a milestone.
function coordinate(position: number, control: number) {
	return (
		position *
		position *
		(CUBIC_DEGREE * (1 - position) * control + position)
	);
}

function parameter(value: number, control: number) {
	let low = 0;
	let high = 1;
	for (let step = 0; step < SEARCH_STEPS; step++) {
		const mid = (low + high) / 2;
		if (coordinate(mid, control) < value) low = mid;
		else high = mid;
	}
	return (low + high) / 2;
}

function stopAt(target: number): Reveal {
	if (target === 1)
		return {
			kind: "complete",
			progress: 1,
			target: 1,
			elapsedMs: DURATION_MS,
		};
	return {
		kind: "paused",
		target,
		progress: target,
		elapsedMs: DURATION_MS * coordinate(parameter(target, 1), EASE_OUT_X),
	};
}

/** A replacement page can withdraw unfinished work. Only the portion
 *  already on screen is irreversible. */
function onTarget(
	state: Extract<Reveal, { kind: "advancing" | "paused" }>,
	event: Extract<RevealEvent, { type: "target" }>
): Reveal {
	const target = Math.max(state.progress, Math.min(1, event.value));
	if (Number.isNaN(target)) return state;
	if (target === state.progress) return { ...state, kind: "paused", target };
	if (event.reducedMotion) return stopAt(target);
	return { ...state, kind: "advancing", target };
}

function onFrame(
	state: Extract<Reveal, { kind: "advancing" }>,
	event: Extract<RevealEvent, { type: "frame" }>
): Reveal {
	if (event.elapsedMs <= 0) return state;
	const elapsedMs = state.elapsedMs + event.elapsedMs;
	if (elapsedMs >= DURATION_MS) return stopAt(state.target);
	const progress = coordinate(
		parameter(elapsedMs / DURATION_MS, EASE_OUT_X),
		1
	);
	return progress >= state.target
		? stopAt(state.target)
		: { ...state, elapsedMs, progress };
}

const revealMachine = machine<Reveal, RevealEvent>({ name: "reveal" }).on({
	advancing: {
		target: onTarget,
		frame: onFrame,
	},
	paused: {
		target: onTarget,
		frame: "ignore",
	},
	complete: "ignore",
});

export const transition = revealMachine.transition;
