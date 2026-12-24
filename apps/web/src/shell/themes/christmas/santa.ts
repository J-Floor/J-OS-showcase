import {
	duckCarol,
	isCarolStopped,
	onCarolStop,
	restoreCarol,
} from "./carol.ts";
import santaUrl from "./santa.mp3";

const SANTA_VOLUME = 0.8;
/** Refusals of one play, which say nothing about the element. */
const REFUSALS = new Set(["AbortError", "NotAllowedError"]);

let speaker: HTMLAudioElement | undefined;
let isUnlocked = false;

/** Santa's element, made on first use. */
function speakerElement(): HTMLAudioElement {
	if (speaker) return speaker;
	speaker = new Audio(santaUrl);
	speaker.volume = SANTA_VOLUME;
	return speaker;
}

function restoreOnEnd(): void {
	restoreCarol();
}

/** Lets go of an element whose load failed, so the next door makes a new one.
 *  The new one is not unlocked yet. */
function discardSpeaker(element: HTMLAudioElement, error: unknown): void {
	if (element !== speaker) return;
	if (error instanceof DOMException && REFUSALS.has(error.name)) return;
	speaker = undefined;
	isUnlocked = false;
}

/** Safari on iPhone refuses a sound that starts seconds after a tap. So the
 *  first gesture starts Santa muted, stops him at once, and rewinds him: the
 *  element may then play later on its own. Nothing is heard. */
function unlockSanta(): void {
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
	if (isUnlocked || isCarolStopped()) return;
	unlockSanta();
}

/** While the theme is worn, unlocks Santa on the first click or key, once per
 *  element and not while the person has the music stopped. Returns what stops
 *  the listening. */
export function armSanta(): () => void {
	const listening = new AbortController();
	const { signal } = listening;
	document.addEventListener("click", unlockOnGesture, { signal });
	document.addEventListener("keydown", unlockOnGesture, { signal });
	return () => {
		listening.abort();
	};
}

/** Santa's cheer when a door opens. Silent while the person has the music
 *  stopped; the carol is lowered while Santa speaks. */
export function cheer(): void {
	if (isCarolStopped()) return;
	const element = speakerElement();
	element.currentTime = 0;
	element.addEventListener("ended", restoreOnEnd, { once: true });
	duckCarol();
	// A refused play is ignored; the carol comes back at its own level.
	Promise.resolve(element.play()).catch((error: unknown) => {
		discardSpeaker(element, error);
		restoreCarol();
	});
}

/** Stops Santa, and brings the carol back to its own level. */
export function silenceSanta(): void {
	speaker?.pause();
	restoreCarol();
}

onCarolStop(silenceSanta);
