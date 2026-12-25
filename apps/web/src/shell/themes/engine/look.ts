import type { Theme } from "@j-os/design-system";
import type { Accessor, Component } from "solid-js";

import type { SoundSet } from "../../../shared/soundTokens.ts";

/** How strongly things fall, from 0 to 1, and the wind in pixels a second,
 *  positive to the right. */
export type Conditions = { intensity: number; wind: number };

/** A colour in each theme. */
export type SchemeColour = Record<Theme, string>;

/** What falls, and what it does where it lands: snow piles up, rain splashes,
 *  litter (confetti, leaves) lies where it fell. */
export type Fall =
	| {
			lands: "pile";
			flake: SchemeColour;
			shade: SchemeColour;
			outline: string;
	  }
	| { lands: "splash"; colour: SchemeColour }
	| {
			lands: "litter";
			shape: "paper" | "leaf";
			colours: readonly string[];
			/** One piece per this many square pixels. */
			area: number;
	  };

/** What hangs under the top bar: a drawing hung at (0, 0), and the tones it
 *  takes in turn. */
export type Trim = {
	hanging: Component<{ tone: string }>;
	tones: readonly string[];
};

/** A surface that things land on, in window coordinates. */
export type Surface = {
	id: number;
	x: number;
	y: number;
	width: number;
	clipTop: number;
	clipBottom: number;
	isCard: boolean;
};

/** A loose bit on the shared canvas. It moves by itself until it fades. */
export type Spark = {
	x: number;
	y: number;
	velocityX: number;
	velocityY: number;
	radius: number;
	colour: string;
	gravity: number;
	/** Share of its opacity lost each second. */
	fade: number;
	/** Share of its speed lost each second. */
	drag?: number;
	/** Draws a streak along its path instead of a dot. */
	hasTrail?: boolean;
};

/** What a sky or a scene may use. All looks share one canvas and one frame
 *  loop, which runs only while something needs it. */
export type Stage = {
	root: HTMLElement;
	theme: Accessor<Theme>;
	/** Reduced motion: draw one still picture. */
	isStill: Accessor<boolean>;
	/** The day on show. */
	now: Accessor<Date>;
	surfaces: () => readonly Surface[];
	/** Calls `place` each time the surfaces were measured, also while the stage
	 *  is still, until the returned function is called. */
	onSurfaces: (place: () => void) => () => void;
	/** While the stage is still, sparks stay where they are put. */
	throwSparks: (sparks: readonly Spark[]) => void;
	/** Takes every spark off, such as a still picture that is over. */
	clearSparks: () => void;
	/** Calls `step` on every frame until the returned function is called. Never
	 *  while the stage is still. */
	onFrame: (step: (seconds: number, time: number) => void) => () => void;
	/** Calls `press` for a press at a point of the window where no control,
	 *  link or row of the app lies. Returns what stops it. */
	onFreePress: (press: (x: number, y: number) => void) => () => void;
};

/** One weather or one event: the slots it fills. Colours, the sidebar's frame
 *  and the logo's hat are not here: they are plain CSS under the root's
 *  attributes. */
export type Look = {
	sky?: Component<{ stage: Stage }>;
	fall?: Fall | ((now: Date) => Fall | undefined);
	trim?: Trim;
	scene?: Component<{ stage: Stage }>;
	sounds?: SoundSet;
	/** The address of a looping recording. */
	music?: string;
	/** Runs when the look is put on. Returns what to do when it comes off. */
	wear?: () => () => void;
};
