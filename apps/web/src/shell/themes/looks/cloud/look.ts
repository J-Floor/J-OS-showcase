import type { Look } from "../../engine/look.ts";
import { Clouds } from "../skies/Clouds.tsx";

export const cloud = { sky: Clouds } satisfies Look;
