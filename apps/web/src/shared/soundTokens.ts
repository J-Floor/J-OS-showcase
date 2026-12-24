import { ignore } from "@j-os/result";
import { Result } from "neverthrow";

type SoundToken = "doorOpened";

export type SoundSet = Partial<Record<SoundToken, () => void>>;

/** One wearer per set put on: each `wearSounds` call makes its own handle,
 *  so taking off an earlier set cannot take off a later one. */
type Wearing = { sounds: SoundSet };

let worn: Wearing | null = null;

const tryPlay = Result.fromThrowable((play: () => void) => {
	play();
});

/** Plays the worn set's sound for `token`. Silent when no set is worn or the
 *  set has none for it. A sound that throws is ignored here, so the flow that
 *  asked for it carries on. */
export function playSound(token: SoundToken): void {
	const play = worn?.sounds[token];
	if (play === undefined) return;
	ignore(tryPlay(play));
}

/** Puts `sounds` on in place of the set worn before. Returns the function that
 *  takes this set off; it does nothing once a later set is worn. */
export function wearSounds(sounds: SoundSet): () => void {
	const wearing: Wearing = { sounds };
	worn = wearing;
	return () => {
		if (worn === wearing) worn = null;
	};
}
