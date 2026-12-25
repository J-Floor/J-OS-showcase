import type { Look } from "../../engine/look.ts";
import { SNOW_FALL } from "../falls.ts";
import { Clouds } from "../skies/Clouds.tsx";

export const snow = { sky: Clouds, fall: SNOW_FALL } satisfies Look;
