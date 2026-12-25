import type { Fall, Look } from "../../engine/look.ts";
import { zurichDay } from "../../engine/zurichDay.ts";
import { Gusts } from "../scenes/Gusts.tsx";
import { Clouds } from "../skies/Clouds.tsx";

const BLOSSOM = ["#f4a6c0", "#f9c9d8", "#e986a8"];
const GREEN_LEAVES = ["#4f8f3a", "#7fae48", "#2f6f38"];
const AUTUMN_LEAVES = ["#c8641b", "#d99a2b", "#8a4b1c", "#7d8c2e"];
const MARCH = 3;
const MAY = 5;
const JUNE = 6;
const AUGUST = 8;
const SEPTEMBER = 9;
const NOVEMBER = 11;
const APRIL = 4;
const JULY = 7;
const OCTOBER = 10;
const BLOSSOM_MONTHS = [MARCH, APRIL, MAY];
const GREEN_MONTHS = [JUNE, JULY, AUGUST];
const AUTUMN_MONTHS = [SEPTEMBER, OCTOBER, NOVEMBER];
const LEAF_AREA = 15000;
const MONTH_START = 5;
const MONTH_END = 7;

function coloursOf(month: number): readonly string[] | undefined {
	if (BLOSSOM_MONTHS.includes(month)) return BLOSSOM;
	if (GREEN_MONTHS.includes(month)) return GREEN_LEAVES;
	if (AUTUMN_MONTHS.includes(month)) return AUTUMN_LEAVES;
	return undefined;
}

/** What the wind carries on `now`, in Zurich time: blossom from March, green
 *  leaves from June, coloured leaves from September, and only gusts from
 *  December to February. */
export function windFall(now: Date): Fall | undefined {
	const month = Number(zurichDay(now).slice(MONTH_START, MONTH_END));
	const colours = coloursOf(month);
	if (colours === undefined) return undefined;
	return { lands: "litter", shape: "leaf", colours, area: LEAF_AREA };
}

export const wind = {
	sky: Clouds,
	scene: Gusts,
	fall: windFall,
} satisfies Look;
