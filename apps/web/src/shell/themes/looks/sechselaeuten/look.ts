import type { Look } from "../../engine/look.ts";
import { Boeoegg } from "../scenes/Boeoegg.tsx";
import { Guild } from "../trims/Guild.tsx";

export const sechselaeuten = {
	trim: { hanging: Guild, tones: ["#1f62b5", "#ffffff"] },
	scene: Boeoegg,
} satisfies Look;
