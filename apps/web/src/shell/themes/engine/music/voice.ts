import {
	duckMusic,
	isMusicStopped,
	onMusicStop,
	restoreMusic,
} from "./player.ts";

const VOICE_VOLUME = 0.8;
/** Refusals of one play, which say nothing about the element. */
const REFUSALS = new Set(["AbortError", "NotAllowedError"]);

function restoreOnEnd(): void {
	restoreMusic();
}

/** A spoken voice. The music is lowered while it speaks. Make each voice once:
 *  it listens for the person's stop for as long as the page lives. */
export function createVoice(url: string): {
	arm(): () => void;
	speak(): void;
	silence(): void;
} {
	let speaker: HTMLAudioElement | undefined;
	let isUnlocked = false;

	/** The voice's element, made on first use. */
	function speakerElement(): HTMLAudioElement {
		if (speaker) return speaker;
		speaker = new Audio(url);
		speaker.volume = VOICE_VOLUME;
		return speaker;
	}

	/** Lets go of an element whose load failed, so the next speak makes a new
	 *  one. The new one is not unlocked yet. */
	function discardSpeaker(element: HTMLAudioElement, error: unknown): void {
		if (element !== speaker) return;
		if (error instanceof DOMException && REFUSALS.has(error.name)) return;
		speaker = undefined;
		isUnlocked = false;
	}

	/** Safari on iPhone refuses a sound that starts seconds after a tap. So the
	 *  first gesture starts the voice muted, stops it at once, and rewinds it:
	 *  the element may then play later on its own. Nothing is heard. */
	function unlockVoice(): void {
		const element = speakerElement();
		element.muted = true;
		Promise.resolve(element.play()).catch(() => {
			// The stop below ends this play; the rejection is ours to ignore.
		});
		element.pause();
		element.currentTime = 0;
		element.muted = false;
		isUnlocked = true;
	}

	function unlockOnGesture(): void {
		if (isUnlocked || isMusicStopped()) return;
		unlockVoice();
	}

	/** While the theme is worn, unlocks the voice on the first click or key,
	 *  once per element and not while the person has the music stopped.
	 *  Returns what stops the listening. */
	function arm(): () => void {
		const listening = new AbortController();
		const { signal } = listening;
		document.addEventListener("click", unlockOnGesture, { signal });
		document.addEventListener("keydown", unlockOnGesture, { signal });
		return () => {
			listening.abort();
		};
	}

	/** Plays the voice from its start. Silent while the person has the music
	 *  stopped; the music is lowered while the voice speaks. */
	function speak(): void {
		if (isMusicStopped()) return;
		const element = speakerElement();
		element.currentTime = 0;
		element.addEventListener("ended", restoreOnEnd, { once: true });
		duckMusic();
		// A refused play is ignored; the music comes back at its own level.
		Promise.resolve(element.play()).catch((error: unknown) => {
			discardSpeaker(element, error);
			restoreMusic();
		});
	}

	/** Stops the voice, and brings the music back to its own level. */
	function silence(): void {
		speaker?.pause();
		restoreMusic();
	}

	onMusicStop(silence);
	return { arm, speak, silence };
}
