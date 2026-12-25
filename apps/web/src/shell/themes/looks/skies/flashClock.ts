/** The first flash comes this many seconds after the sky appears. */
const FIRST_FLASH_SECONDS = 4;
const GAP_MIN_SECONDS = 8;
const GAP_MAX_SECONDS = 15;

/** Says when a lightning flash is due. Flashes are never closer than
 *  `GAP_MIN_SECONDS` apart. */
export function createFlashClock(random: () => number = Math.random): {
	advance: (seconds: number) => boolean;
} {
	let elapsed = 0;
	let next = FIRST_FLASH_SECONDS;
	return {
		/** Moves the clock on by `seconds`; true when a flash fires in them. */
		advance(seconds: number): boolean {
			elapsed += seconds;
			if (elapsed <= next) return false;
			next =
				elapsed +
				GAP_MIN_SECONDS +
				random() * (GAP_MAX_SECONDS - GAP_MIN_SECONDS);
			return true;
		},
	};
}
