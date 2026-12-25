import { describe, expect, it } from "vitest";

import {
	type PlayerEffect,
	type PlayerEvent,
	type PlayerState,
	playerMachine,
} from "./playerMachine.ts";

type Kind = PlayerState["kind"];

const STATES: Record<Kind, PlayerState> = {
	silent: { kind: "silent" },
	starting: { kind: "starting" },
	waiting: { kind: "waiting" },
	playing: { kind: "playing" },
	resting: { kind: "resting" },
};

const EVENTS: PlayerEvent[] = [
	{ type: "entered" },
	{ type: "enteredHidden" },
	{ type: "pressed" },
	{ type: "gestured" },
	{ type: "started" },
	{ type: "blocked" },
	{ type: "failed" },
	{ type: "left" },
	{ type: "hid" },
	{ type: "shown" },
];

const PLAY = { type: "play" } as const;
const PAUSE = { type: "pause" } as const;
const DISCARD = { type: "discard" } as const;
const REMEMBER_ON = { type: "rememberOn" } as const;
const REMEMBER_OFF = { type: "rememberOff" } as const;

type Row = [Kind, PlayerEvent["type"], Kind, PlayerEffect[]];

/** Every state and event, with the next state and the effects it asks for. */
const TABLE: Row[] = [
	["silent", "entered", "starting", [PLAY]],
	["silent", "enteredHidden", "resting", []],
	["silent", "pressed", "starting", [PLAY, REMEMBER_ON]],
	["silent", "gestured", "silent", []],
	["silent", "started", "silent", []],
	["silent", "blocked", "silent", []],
	["silent", "failed", "silent", []],
	["silent", "left", "silent", []],
	["silent", "hid", "silent", []],
	["silent", "shown", "silent", []],

	["starting", "entered", "starting", []],
	["starting", "enteredHidden", "starting", []],
	["starting", "pressed", "silent", [PAUSE, REMEMBER_OFF]],
	["starting", "gestured", "starting", []],
	["starting", "started", "playing", []],
	["starting", "blocked", "waiting", []],
	["starting", "failed", "silent", [DISCARD]],
	["starting", "left", "silent", [PAUSE]],
	["starting", "hid", "resting", [PAUSE]],
	["starting", "shown", "starting", []],

	["waiting", "entered", "waiting", []],
	["waiting", "enteredHidden", "waiting", []],
	["waiting", "pressed", "starting", [PLAY, REMEMBER_ON]],
	["waiting", "gestured", "starting", [PLAY]],
	["waiting", "started", "waiting", []],
	["waiting", "blocked", "waiting", []],
	["waiting", "failed", "waiting", []],
	["waiting", "left", "silent", []],
	["waiting", "hid", "waiting", []],
	["waiting", "shown", "waiting", []],

	["playing", "entered", "playing", []],
	["playing", "enteredHidden", "playing", []],
	["playing", "pressed", "silent", [PAUSE, REMEMBER_OFF]],
	["playing", "gestured", "playing", []],
	["playing", "started", "playing", []],
	["playing", "blocked", "playing", []],
	["playing", "failed", "silent", []],
	["playing", "left", "silent", [PAUSE]],
	["playing", "hid", "resting", [PAUSE]],
	["playing", "shown", "playing", []],

	["resting", "entered", "resting", []],
	["resting", "enteredHidden", "resting", []],
	["resting", "pressed", "resting", []],
	["resting", "gestured", "resting", []],
	["resting", "started", "resting", []],
	["resting", "blocked", "resting", []],
	["resting", "failed", "resting", []],
	["resting", "left", "silent", []],
	["resting", "hid", "resting", []],
	["resting", "shown", "starting", [PLAY]],
];

function eventOf(type: PlayerEvent["type"]): PlayerEvent {
	const event = EVENTS.find((candidate) => candidate.type === type);
	if (!event) throw new Error(`no event ${type}`);
	return event;
}

describe("playerMachine", () => {
	it("has a row for every state and event", () => {
		expect(TABLE).toHaveLength(Object.keys(STATES).length * EVENTS.length);
	});

	it.each(TABLE)("%s + %s -> %s", (from, type, to, effects) => {
		const step = playerMachine.transition(STATES[from], eventOf(type));
		expect(step).toEqual({ state: { kind: to }, effects });
	});
});
