import type { Look } from "../../engine/look.ts";
import { Mist } from "../skies/Mist.tsx";

export const fog = { sky: Mist } satisfies Look;
