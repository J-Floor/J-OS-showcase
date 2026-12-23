import { effectMachine, type NoContext, type Step } from "@j-os/machine";

/**
 * `waiting`: the page has just scrolled, and is pulled if it now rests.
 * `held`: a finger or the mouse button is down, so the page is the reader's;
 * `hasScrolled` says whether there is a pull to think about after it lets go.
 */
export type MagnetState =
	| { kind: "idle" | "waiting" | "gliding" }
	| { kind: "held"; hasScrolled: boolean };

export type MagnetEvent =
	| { type: "scrolled" }
	/** The page has rested; `target` is where it is pulled to, if anywhere. */
	| { type: "rested"; target: number | undefined }
	| { type: "grabbed" }
	| { type: "released" }
	/** The wheel turned or a key was pressed. */
	| { type: "tookOver" }
	| { type: "arrived" };

export type MagnetEffect =
	| { type: "startWait" | "stopWait" | "stopGlide" }
	| { type: "startGlide"; target: number };

type MagnetStep = Step<MagnetState, MagnetEffect>;

export const initialState: MagnetState = { kind: "idle" };

function wait(): MagnetStep {
	return { state: { kind: "waiting" }, effects: [{ type: "startWait" }] };
}

function rest(
	_state: MagnetState,
	{ target }: Extract<MagnetEvent, { type: "rested" }>
): MagnetStep {
	return target === undefined
		? { state: { kind: "idle" }, effects: [] }
		: {
				state: { kind: "gliding" },
				effects: [{ type: "startGlide", target }],
			};
}

const magnetMachine = effectMachine<
	MagnetState,
	MagnetEvent,
	NoContext,
	MagnetEffect
>({
	name: "magnet",
}).on({
	idle: {
		scrolled: wait,
		rested: "ignore",
		grabbed: () => ({
			state: { kind: "held", hasScrolled: false },
			effects: [],
		}),
		released: "ignore",
		tookOver: "ignore",
		arrived: "ignore",
	},
	waiting: {
		scrolled: wait,
		rested: rest,
		grabbed: () => ({
			state: { kind: "held", hasScrolled: true },
			effects: [{ type: "stopWait" }],
		}),
		released: "ignore",
		tookOver: () => ({
			state: { kind: "idle" },
			effects: [{ type: "stopWait" }],
		}),
		arrived: "ignore",
	},
	gliding: {
		// The glide scrolls the page itself.
		scrolled: "ignore",
		rested: "ignore",
		grabbed: () => ({
			state: { kind: "held", hasScrolled: false },
			effects: [{ type: "stopGlide" }],
		}),
		released: "ignore",
		tookOver: () => ({
			state: { kind: "idle" },
			effects: [{ type: "stopGlide" }],
		}),
		arrived: () => ({ state: { kind: "idle" }, effects: [] }),
	},
	held: {
		scrolled: () => ({
			state: { kind: "held", hasScrolled: true },
			effects: [],
		}),
		rested: "ignore",
		grabbed: "ignore",
		released: (state) =>
			state.hasScrolled
				? wait()
				: { state: { kind: "idle" }, effects: [] },
		tookOver: "ignore",
		arrived: "ignore",
	},
});

export const transition = magnetMachine.transition;
