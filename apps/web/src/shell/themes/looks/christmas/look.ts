import type { Look } from "../../engine/look.ts";
import { createVoice } from "../../engine/music/voice.ts";
import { SNOW_FALL } from "../falls.ts";
import { Bulb } from "../trims/Bulb.tsx";

import carolUrl from "./carol.mp3";
import santaUrl from "./santa.mp3";

/** Santa's voice: made once, when this module loads. */
const santa = createVoice(santaUrl);

export const christmas = {
	trim: {
		hanging: Bulb,
		tones: ["#c8202f", "#f2b632", "#2f8f57", "#3f7fc4"],
	},
	fall: SNOW_FALL,
	sounds: {
		doorOpened: () => {
			santa.speak();
		},
	},
	music: carolUrl,
	wear: () => {
		const stopListening = santa.arm();
		return () => {
			stopListening();
			santa.silence();
		};
	},
} satisfies Look;
