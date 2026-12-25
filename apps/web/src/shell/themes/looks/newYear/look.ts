import type { Look } from "../../engine/look.ts";
import { NewYearFireworks } from "../scenes/Fireworks.tsx";
import { Bulb } from "../trims/Bulb.tsx";

import music from "./music.mp3";

export const newYear = {
	trim: { hanging: Bulb, tones: ["#e0a100", "#f2c230", "#c98a00"] },
	scene: NewYearFireworks,
	music,
} satisfies Look;
