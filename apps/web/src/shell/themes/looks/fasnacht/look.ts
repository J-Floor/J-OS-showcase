import type { Look } from "../../engine/look.ts";
import { CONFETTI_COLOURS, CONFETTI_FALL } from "../falls.ts";
import { Flag } from "../trims/Flag.tsx";

import music from "./music.mp3";

export const fasnacht = {
	trim: {
		hanging: Flag,
		tones: CONFETTI_COLOURS,
	},
	fall: CONFETTI_FALL,
	music,
} satisfies Look;
