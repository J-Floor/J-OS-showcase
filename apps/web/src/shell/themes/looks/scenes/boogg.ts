import { machine } from "@j-os/machine";

/** The Böögg, the straw man burnt on Sechseläuten. Its fire burns, its head
 *  comes off after a while, and a press lights it again. */
export type BooggState =
	| { kind: "burning"; dueIn: number }
	| { kind: "headless" }
	| { kind: "relit"; dueIn: number };

export type BooggEvent =
	| { type: "tick"; seconds: number }
	| { type: "press"; dueIn: number };

/** The seconds from lighting to the head coming off: the caller picks one. */
export const BOOGG_SECONDS = { min: 9, max: 14 } as const;

function countDown(dueIn: number, seconds: number): BooggState {
	const left = dueIn - seconds;
	return left <= 0 ? { kind: "headless" } : { kind: "burning", dueIn: left };
}

/** Lit: the head is on and counts down. Headless: the head is off, until a
 *  press. Relit: the head is back, and the counting starts on the next tick. */
export const booggMachine = machine<BooggState, BooggEvent>({
	name: "Böögg",
}).on({
	burning: {
		tick: (state, event) => countDown(state.dueIn, event.seconds),
		press: (_state, event) => ({ kind: "relit", dueIn: event.dueIn }),
	},
	headless: {
		tick: "ignore",
		press: (_state, event) => ({ kind: "relit", dueIn: event.dueIn }),
	},
	relit: {
		tick: (state, event) => countDown(state.dueIn, event.seconds),
		press: (_state, event) => ({ kind: "relit", dueIn: event.dueIn }),
	},
});
