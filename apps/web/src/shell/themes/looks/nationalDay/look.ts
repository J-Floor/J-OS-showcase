import type { Look } from "../../engine/look.ts";
import { NationalDayFireworks } from "../scenes/Fireworks.tsx";
import { Lantern } from "../trims/Lantern.tsx";

export const nationalDay = {
	trim: { hanging: Lantern, tones: ["#d8232a"] },
	scene: NationalDayFireworks,
} satisfies Look;
