import type { Look } from "../../engine/look.ts";
import { Eggs } from "../scenes/Eggs.tsx";
import { Egg } from "../trims/Egg.tsx";

export const easter = {
	trim: { hanging: Egg, tones: ["#f29bb2", "#8fc9e8", "#f7d25c", "#a9d18e"] },
	scene: Eggs,
} satisfies Look;
