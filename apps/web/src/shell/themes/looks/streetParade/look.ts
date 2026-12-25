import type { Look } from "../../engine/look.ts";
import { Beams } from "../skies/Beams.tsx";
import { Disco } from "../trims/Disco.tsx";

import music from "./music.mp3";

export const streetParade = {
	trim: { hanging: Disco, tones: ["#c9d3e0"] },
	sky: Beams,
	music,
} satisfies Look;
