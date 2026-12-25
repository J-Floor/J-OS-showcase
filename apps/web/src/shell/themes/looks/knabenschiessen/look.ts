import type { Look } from "../../engine/look.ts";
import { Target } from "../scenes/Target.tsx";
import { Green } from "../trims/Green.tsx";

export const knabenschiessen = {
	trim: { hanging: Green, tones: ["#1f7a45", "#ffffff"] },
	scene: Target,
} satisfies Look;
