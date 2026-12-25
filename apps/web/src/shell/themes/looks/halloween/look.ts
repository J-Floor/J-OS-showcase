import type { Look } from "../../engine/look.ts";
import { Bats } from "../scenes/Bats.tsx";
import { Pumpkin } from "../trims/Pumpkin.tsx";

import music from "./music.mp3";

export const halloween = {
	trim: { hanging: Pumpkin, tones: ["#e8751a"] },
	scene: Bats,
	music,
} satisfies Look;
