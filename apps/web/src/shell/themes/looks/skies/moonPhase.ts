/** A new moon, counted from: 2000-01-06 18:14 UTC. */
const EPOCH_YEAR = 2000;
const EPOCH_MONTH = 0;
const EPOCH_DAY = 6;
const EPOCH_HOUR = 18;
const EPOCH_MINUTE = 14;
const NEW_MOON_EPOCH = Date.UTC(
	EPOCH_YEAR,
	EPOCH_MONTH,
	EPOCH_DAY,
	EPOCH_HOUR,
	EPOCH_MINUTE
);
const MILLISECONDS_A_DAY = 864e5;
const DAYS_A_CYCLE = 29.530588853;

/** The moon's phase at `now`: 0 at a new moon, 0.5 at a full one, back to 0 in
 *  a cycle. The modulo keeps a date before the epoch inside 0 to 1. */
export function moonPhase(now: Date): number {
	const cycles =
		(now.getTime() - NEW_MOON_EPOCH) / MILLISECONDS_A_DAY / DAYS_A_CYCLE;
	return ((cycles % 1) + 1) % 1;
}
