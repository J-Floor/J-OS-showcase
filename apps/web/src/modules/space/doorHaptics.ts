const BUZZ_MS = 40;
const GAP_MS = 60;
const LONG_BUZZ_MS = 250;

/** Vibration patterns (ms on, off, on…) for door outcomes. */
export const HAPTICS = {
	error: [BUZZ_MS, GAP_MS, BUZZ_MS],
	warning: [BUZZ_MS],
	success: [LONG_BUZZ_MS],
} as const;

/** Vibrates where the platform can (not iOS); does nothing elsewhere. */
export function vibrate(pattern: readonly number[]): void {
	if (typeof navigator !== "undefined" && "vibrate" in navigator)
		navigator.vibrate([...pattern]);
}
