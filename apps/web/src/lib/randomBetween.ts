/** A number from `low` up to `high`, drawn with `random`. */
export function randomBetween(
	low: number,
	high: number,
	random: () => number = Math.random
): number {
	return low + random() * (high - low);
}
