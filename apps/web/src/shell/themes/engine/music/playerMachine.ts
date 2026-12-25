import { effectMachine, type NoContext, type Step } from "@j-os/machine";

/** The music's playback, as the person hears it. `waiting` is a browser that
 *  wants a click before it lets the music start. `resting` is a page that is
 *  hidden, such as a locked phone in a pocket. */
export type PlayerState =
	| { kind: "silent" }
	| { kind: "starting" }
	| { kind: "waiting" }
	| { kind: "playing" }
	| { kind: "resting" };

export type PlayerEvent =
	| { type: "entered" }
	| { type: "enteredHidden" }
	| { type: "pressed" }
	| { type: "gestured" }
	| { type: "started" }
	| { type: "blocked" }
	| { type: "failed" }
	| { type: "left" }
	| { type: "hid" }
	| { type: "shown" };

export type PlayerEffect =
	| { type: "play" }
	| { type: "pause" }
	| { type: "discard" }
	| { type: "rememberOn" }
	| { type: "rememberOff" };

type PlayerStep = Step<PlayerState, PlayerEffect>;

function to(kind: PlayerState["kind"], ...effects: PlayerEffect[]): PlayerStep {
	return { state: { kind }, effects };
}

export const playerMachine = effectMachine<
	PlayerState,
	PlayerEvent,
	NoContext,
	PlayerEffect
>({ name: "player" }).on({
	silent: {
		entered: () => to("starting", { type: "play" }),
		enteredHidden: () => to("resting"),
		pressed: () => to("starting", { type: "play" }, { type: "rememberOn" }),
		gestured: "ignore",
		started: "ignore",
		blocked: "ignore",
		failed: "ignore",
		left: "ignore",
		hid: "ignore",
		shown: "ignore",
	},
	starting: {
		entered: "ignore",
		enteredHidden: "ignore",
		pressed: () => to("silent", { type: "pause" }, { type: "rememberOff" }),
		gestured: "ignore",
		started: () => to("playing"),
		blocked: () => to("waiting"),
		failed: () => to("silent", { type: "discard" }),
		left: () => to("silent", { type: "pause" }),
		hid: () => to("resting", { type: "pause" }),
		shown: "ignore",
	},
	waiting: {
		entered: "ignore",
		enteredHidden: "ignore",
		pressed: () => to("starting", { type: "play" }, { type: "rememberOn" }),
		gestured: () => to("starting", { type: "play" }),
		started: "ignore",
		blocked: "ignore",
		failed: "ignore",
		left: () => to("silent"),
		hid: "ignore",
		shown: "ignore",
	},
	playing: {
		entered: "ignore",
		enteredHidden: "ignore",
		pressed: () => to("silent", { type: "pause" }, { type: "rememberOff" }),
		gestured: "ignore",
		started: "ignore",
		blocked: "ignore",
		failed: () => to("silent"),
		left: () => to("silent", { type: "pause" }),
		hid: () => to("resting", { type: "pause" }),
		shown: "ignore",
	},
	resting: {
		entered: "ignore",
		enteredHidden: "ignore",
		pressed: "ignore",
		gestured: "ignore",
		started: "ignore",
		blocked: "ignore",
		failed: "ignore",
		left: () => to("silent"),
		hid: "ignore",
		shown: () => to("starting", { type: "play" }),
	},
});
