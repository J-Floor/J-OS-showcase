import { expect, it } from "vitest";

import {
	type MagnetEffect,
	type MagnetEvent,
	type MagnetState,
	transition,
} from "./magnetMachine.ts";

const idle: MagnetState = { kind: "idle" };
const waiting: MagnetState = { kind: "waiting" };
const gliding: MagnetState = { kind: "gliding" };
const held: MagnetState = { kind: "held", hasScrolled: false };
const dragged: MagnetState = { kind: "held", hasScrolled: true };

const scrolled: MagnetEvent = { type: "scrolled" };
const near: MagnetEvent = { type: "rested", target: 900 };
const far: MagnetEvent = { type: "rested", target: undefined };
const grabbed: MagnetEvent = { type: "grabbed" };
const released: MagnetEvent = { type: "released" };
const tookOver: MagnetEvent = { type: "tookOver" };
const arrived: MagnetEvent = { type: "arrived" };

const startWait: MagnetEffect = { type: "startWait" };
const stopWait: MagnetEffect = { type: "stopWait" };
const startGlide: MagnetEffect = { type: "startGlide", target: 900 };
const stopGlide: MagnetEffect = { type: "stopGlide" };

it.each<[MagnetState, MagnetEvent, MagnetState, MagnetEffect[]]>([
	[idle, scrolled, waiting, [startWait]],
	[idle, near, idle, []],
	[idle, grabbed, held, []],
	[idle, released, idle, []],
	[idle, tookOver, idle, []],
	[idle, arrived, idle, []],
	[waiting, scrolled, waiting, [startWait]],
	[waiting, near, gliding, [startGlide]],
	[waiting, far, idle, []],
	[waiting, grabbed, dragged, [stopWait]],
	[waiting, released, waiting, []],
	[waiting, tookOver, idle, [stopWait]],
	[waiting, arrived, waiting, []],
	[gliding, scrolled, gliding, []],
	[gliding, near, gliding, []],
	[gliding, grabbed, held, [stopGlide]],
	[gliding, released, gliding, []],
	[gliding, tookOver, idle, [stopGlide]],
	[gliding, arrived, idle, []],
	[held, scrolled, dragged, []],
	[held, near, held, []],
	[held, grabbed, held, []],
	[held, released, idle, []],
	[held, tookOver, held, []],
	[held, arrived, held, []],
	[dragged, scrolled, dragged, []],
	[dragged, near, dragged, []],
	[dragged, grabbed, dragged, []],
	[dragged, released, waiting, [startWait]],
	[dragged, tookOver, dragged, []],
	[dragged, arrived, dragged, []],
])("from %j, %j leads to %j", (from, event, state, effects) => {
	expect(transition(from, event)).toEqual({ state, effects });
});
