import type { Fall } from "../engine/look.ts";

/** The falls several looks share. Each look names one of them; the look's own
 *  folder holds only what is its own. */
export const SNOW_FALL: Fall = {
	lands: "pile",
	flake: { light: "#86b0c6", dark: "#fff" },
	shade: { light: "#fff", dark: "#c9dde6" },
	outline: "#86adbf",
};

export const RAIN_FALL: Fall = {
	lands: "splash",
	colour: { light: "#456f91", dark: "#a9cbe4" },
};

/** The five colours of confetti, which the paper falls and the flags carry. */
export const CONFETTI_COLOURS = [
	"#e4312b",
	"#f6b91a",
	"#1f8a5b",
	"#2a6fd6",
	"#c23b9a",
] as const;

export const CONFETTI_FALL: Fall = {
	lands: "litter",
	shape: "paper",
	colours: CONFETTI_COLOURS,
	area: 9000,
};
