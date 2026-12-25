import { readStored, writeStored } from "@j-os/design-system";
import { ignore } from "@j-os/result";
import { createSignal } from "solid-js";

import { ICONS } from "../../../../shared/icons.ts";

import {
	type PlayerEffect,
	type PlayerEvent,
	type PlayerState,
	playerMachine,
} from "./playerMachine.ts";

/** Storage key for the person's choice: `off` once they stop the music. */
export const MUSIC_STORAGE_KEY = "jf-carol";
const STOPPED = "off";
const MUSIC_VOLUME = 0.5;
const DUCKED_VOLUME = 0.15;
/** Marks the music's own controls: a press on them is sent by the control,
 *  not taken as a gesture that starts the music. */
export const MUSIC_CONTROL = "data-music-control";

const [musicState, setState] = createSignal<PlayerState>({ kind: "silent" });
/** The address of the recording on show, when a theme has one. */
const [recording, setRecording] = createSignal<string | undefined>(undefined);

/** Whether a recording is on show. Without one there is no music button. */
export function hasMusic(): boolean {
	return recording() !== undefined;
}

/** The person's choice since this page loaded. It holds when storage is
 *  blocked. */
let stoppedHere: boolean | undefined;
const stopListeners = new Set<() => void>();

/** Whether the person has the music stopped. */
export function isMusicStopped(): boolean {
	return (
		stoppedHere ??
		readStored("local", MUSIC_STORAGE_KEY).unwrapOr(null) === STOPPED
	);
}

/** Calls `listener` each time the person stops the music. */
export function onMusicStop(listener: () => void): void {
	stopListeners.add(listener);
}

/** Whether the music is on, or about to be. */
export function isMusicOn(): boolean {
	const { kind } = musicState();
	return kind === "starting" || kind === "playing";
}

/** What the music's controls show: the press they offer, and its glyph. */
export function musicFace(): { label: string; glyph: string } {
	return isMusicOn()
		? { label: "Stop music", glyph: ICONS.musicOn }
		: { label: "Play music", glyph: ICONS.musicOff };
}

let song: HTMLAudioElement | undefined;
/** The address the current element was made for. */
let songSource: string | undefined;
let level = MUSIC_VOLUME;

/** The element for the recording on show, made on the first play and again
 *  when the recording changes. */
function songElement(url: string): HTMLAudioElement {
	if (song && songSource === url) return song;
	discardSong();
	song = new Audio(url);
	songSource = url;
	song.loop = true;
	song.volume = level;
	song.addEventListener("pause", onSongPause);
	return song;
}

function nameOf(error: unknown): string {
	return error instanceof DOMException ? error.name : "";
}

function playSong(): void {
	const url = recording();
	if (url === undefined) {
		send({ type: "failed" });
		return;
	}
	const element = songElement(url);
	const playing = Promise.resolve(element.play());
	// An answer that comes after the recording changed is about the old one.
	playing.then(
		() => {
			if (element === song) send({ type: "started" });
		},
		(error: unknown) => {
			if (element !== song) return;
			const name = nameOf(error);
			// Our own pause ends a pending play with an AbortError.
			if (name !== "AbortError")
				send({
					type: name === "NotAllowedError" ? "blocked" : "failed",
				});
		}
	);
}

/** Lets go of an element that is done: its load failed, or another recording
 *  is on show. The next play makes a new one. */
function discardSong(): void {
	song?.removeEventListener("pause", onSongPause);
	song = undefined;
	songSource = undefined;
}

/** Something other than our own pause stopped the element, such as a media
 *  key or a call. Our pause also fires this, but then the element is paused
 *  for the state's own reason, so only an element that is paused on its own
 *  counts. */
function onSongPause(): void {
	if (song?.paused === true) send({ type: "failed" });
}

function onVisibility(): void {
	send({ type: document.hidden ? "hid" : "shown" });
}

function gestured(event: Event): void {
	if (
		event.target instanceof Element &&
		event.target.closest(`[${MUSIC_CONTROL}]`)
	)
		return;
	send({ type: "gestured" });
}

/** Listens for a click or key anywhere while the browser waits for one. */
function listenForGesture(): () => void {
	const types = ["click", "keydown"] as const;
	for (const type of types) document.addEventListener(type, gestured);
	return () => {
		for (const type of types) document.removeEventListener(type, gestured);
	};
}

let stopListening: (() => void) | undefined;

function run(effect: PlayerEffect): void {
	switch (effect.type) {
		case "play":
			playSong();
			break;
		case "pause":
			song?.pause();
			break;
		case "discard":
			discardSong();
			break;
		case "rememberOn":
			stoppedHere = false;
			// Storage has no remove, so an empty value means not stopped.
			ignore(writeStored("local", MUSIC_STORAGE_KEY, ""));
			break;
		case "rememberOff":
			stoppedHere = true;
			ignore(writeStored("local", MUSIC_STORAGE_KEY, STOPPED));
			for (const listener of stopListeners) listener();
			break;
	}
}

function send(event: PlayerEvent): void {
	const before = musicState();
	const step = playerMachine.transition(before, event);
	setState(step.state);
	if (step.state.kind === "waiting" && before.kind !== "waiting")
		stopListening = listenForGesture();
	else if (before.kind === "waiting" && step.state.kind !== "waiting") {
		stopListening?.();
		stopListening = undefined;
	}
	for (const effect of step.effects) run(effect);
}

/** A theme with music is on: its recording plays, unless the person stopped
 *  the music before. Returns what leaves it: call that before the next
 *  recording comes on. */
export function playMusic(url: string): () => void {
	setRecording(url);
	document.addEventListener("visibilitychange", onVisibility);
	if (!isMusicStopped())
		send({ type: document.hidden ? "enteredHidden" : "entered" });
	return () => {
		document.removeEventListener("visibilitychange", onVisibility);
		send({ type: "left" });
		setRecording(undefined);
	};
}

/** The play or stop press. Nothing happens without a recording on show. */
export function toggleMusic(): void {
	if (recording() === undefined) return;
	send({ type: "pressed" });
}

function setLevel(volume: number): void {
	level = volume;
	if (song) song.volume = volume;
}

/** Lowers the music while a voice speaks. */
export function duckMusic(): void {
	setLevel(DUCKED_VOLUME);
}

/** Brings the music back to its own level. */
export function restoreMusic(): void {
	setLevel(MUSIC_VOLUME);
}
