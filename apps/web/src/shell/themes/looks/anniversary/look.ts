import type { Look } from "../../engine/look.ts";
import { CONFETTI_COLOURS, CONFETTI_FALL } from "../falls.ts";
import { Cake } from "../scenes/Cake.tsx";
import { Flag } from "../trims/Flag.tsx";

export const anniversary = {
	trim: {
		hanging: Flag,
		tones: CONFETTI_COLOURS,
	},
	fall: CONFETTI_FALL,
	scene: Cake,
} satisfies Look;
