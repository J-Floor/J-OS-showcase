import {
	createComputed,
	createEffect,
	createMemo,
	createSignal,
	on,
	onCleanup,
} from "solid-js";

import { type SlotState } from "./doorSlotMachine.ts";
import { OTHER_SIDE, type Side, isBothState, sideOf } from "./doorView.ts";

/** Marks each side's wrapper, so a focus keeper can find the buttons. */
export const DOOR_BUTTON_ATTRIBUTE = "data-door-button";

/** How long an exiting side stays mounted if its width transition never
 *  ends. Matches `--jf-animation-duration-morph` (UnlockCard.module.scss): the
 *  transition normally ends the exit first. */
const MORPH_MS = 250;
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

/** The fallback's wait: none when motion is reduced, since no transition
 *  plays then and the exit would never end on its own. */
function exitFallbackMs(): number {
	return typeof window.matchMedia === "function" &&
		window.matchMedia(REDUCED_MOTION).matches
		? 0
		: MORPH_MS;
}

/** One side sliding out. Each exit is its own object, so ending one exit never
 *  ends a later exit of the same side. */
type Leaving = { side: Side };

type Sides = {
	state: SlotState;
	survivor: Side;
	leaving: Leaving | undefined;
};

/** The sides after `state` arrives. Leaving `idle both` starts an exit; any
 *  other state keeps the sides as they are. */
function nextSides(before: Sides | undefined, state: SlotState): Sides {
	if (isBothState(state) || state.kind === "pending" || before === undefined)
		return { state, survivor: "first", leaving: undefined };
	if (!isBothState(before.state)) return { ...before, state };
	const survivor = sideOf(state);
	return { state, survivor, leaving: { side: OTHER_SIDE[survivor] } };
}

/**
 * Which side is the survivor (renders the state) and which side is leaving
 * (slides out for one morph). Set on the transition out of `idle both`, from
 * the action the new state is about; back in `idle both` or `pending`, the
 * survivor resets to the first side. The leaving side ends when its
 * wrapper's width transition ends (`exited`), or at the fallback timer.
 *
 * The sides are memos, not signals written from a computation: a reader that
 * runs first in an update would see the old sides and remount a button.
 */
export function createSides(state: () => SlotState) {
	const sides = createMemo<Sides | undefined>((before) =>
		nextSides(before, state())
	);
	const [ended, setEnded] = createSignal<Leaving | undefined>(undefined);
	const started = createMemo(() => sides()?.leaving);
	const survivor = createMemo((): Side => sides()?.survivor ?? "first");
	const leaving = createMemo((): Side | undefined =>
		started() === ended() ? undefined : started()?.side
	);
	createEffect(() => {
		const exit = started();
		if (exit === undefined) return;
		const timer = setTimeout(() => setEnded(exit), exitFallbackMs());
		onCleanup(() => {
			clearTimeout(timer);
		});
	});
	return {
		survivor,
		leaving,
		/** Ends `side`'s exit, if it is the side leaving. */
		exited(side: Side) {
			if (leaving() === side) setEnded(started());
		},
	};
}

/** The shape a focus keeper keys on. An unknown position's pair and a sticky
 *  result each have a shape of their own: a press reaches a button in those
 *  two, and in no other state. */
type FocusShape = "both" | "dismiss" | SlotState["kind"];

export function focusShape(state: SlotState): FocusShape {
	if (isBothState(state)) return "both";
	if (state.kind === "result" && state.sticky) return "dismiss";
	return state.kind;
}

/** Whether a press can reach a button in this shape. */
function isPressable(shape: FocusShape): boolean {
	return shape === "both" || shape === "idle" || shape === "dismiss";
}

/** Focus is lost when nothing holds it, or when it sits in an inert (exiting)
 *  side: a browser may leave focus on an inert element. */
function isFocusLost(): boolean {
	const active = document.activeElement;
	return !active || active === document.body || !!active.closest("[inert]");
}

/** When the slot swaps content and it held keyboard focus (or focus was lost
 *  with its button going away), focus lands on the surviving side's button
 *  once a pressable shape is back. Returns the ref callback for the slot's
 *  element. */
export function createSlotFocusKeeper(props: {
	shape: () => FocusShape;
}): (element: HTMLDivElement) => void {
	let slotElement: HTMLDivElement | undefined;
	let isOwnsFocus = false;
	// Before the DOM changes: an inert button drops focus on its own, so the
	// slot notes whether it held focus, or focus was already the page's.
	createComputed(
		on(
			() => props.shape(),
			() => {
				const active = document.activeElement;
				const isIdle = !active || active === document.body;
				isOwnsFocus =
					(!!active && !!slotElement?.contains(active)) ||
					(isOwnsFocus && isIdle);
			},
			{ defer: true }
		)
	);
	createEffect(
		on(
			() => props.shape(),
			(current) => {
				if (!isOwnsFocus) return;
				// Focus still held: nothing to restore, and the claim ends here.
				if (!isFocusLost()) {
					isOwnsFocus = false;
					return;
				}
				// Lost in a shape no press reaches: keep the claim for the next
				// shape that has a button.
				if (!isPressable(current)) return;
				// The exiting wrapper is inert, so the survivor's button is the
				// one that takes focus.
				slotElement
					?.querySelector<HTMLButtonElement>(
						`[${DOOR_BUTTON_ATTRIBUTE}]:not([inert]) button`
					)
					?.focus();
				isOwnsFocus = false;
			},
			{ defer: true }
		)
	);
	return (element) => {
		slotElement = element;
	};
}
