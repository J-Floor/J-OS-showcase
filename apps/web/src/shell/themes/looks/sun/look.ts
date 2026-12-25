import type { Look } from "../../engine/look.ts";
import { Sun } from "../skies/Sun.tsx";

export const sun = { sky: Sun } satisfies Look;
