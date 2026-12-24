import { readStored, writeStored } from "@j-os/design-system";
import { ignore } from "@j-os/result";
import { createSignal } from "solid-js";

import { ICONS } from "../../../shared/icons.ts";

import carolUrl from "./carol.mp3";
import {
	type CarolEffect,
	type CarolEvent,
	type CarolState,
	carolMachine,
} from "./carolMachine.ts";

/** Storage key for the person's choice: `off` once they stop the music. */
export const CAROL_STORAGE_KEY = "jf-carol";
const STOPPED = "off";
const CAROL_VOLUME = 0.5;
const DUCKED_VOLUME = 0.15;
/** Marks the carol's own controls: a press on them is sent by the control,
 *  not taken as a gesture that starts the music. */
export const CAROL_CONTROL = "data-carol-control";

const [carolState, setState] = createSignal<CarolState>({ kind: "silent" });

/** The person's choice since this page loaded. It holds when storage is
 *  blocked. */
let stoppedHere: boolean | undefined;
const stopListeners = new Set<() => void>();

/** Whether the person has the music stopped. */
export function isCarolStopped(): boolean {
	return (
		stoppedHere ??
		readStored("local", CAROL_STORAGE_KEY).unwrapOr(null) === STOPPED
	);
}

/** Calls `listener` each time the person stops the music. */
export function onCarolStop(listener: () => void): void {
	stopListeners.add(listener);
}

/** Whether the carol is on, or about to be. */
export function isCarolOn(): boolean {
	const { kind } = carolState();
	return kind === "starting" || kind === "playing";
}

/** What the carol's controls show: the press they offer, and its glyph. */
export function carolFace(): { label: string; glyph: string } {
	return isCarolOn()
		? { label: "Stop music", glyph: ICONS.musicOn }
		: { label: "Play music", glyph: ICONS.musicOff };
}

let song: HTMLAudioElement | undefined;
let level = CAROL_VOLUME;

/** The carol's element, made on the first play. */
function songElement(): HTMLAudioElement {
	if (song) return song;
	song = new Audio(carolUrl);
	song.loop = true;
	song.volume = level;
	song.addEventListener("pause", onSongPause);
	return song;
}

function nameOf(error: unknown): string {
	return error instanceof DOMException ? error.name : "";
}

function playSong(): void {
	const playing = Promise.resolve(songElement().play());
	playing.then(
		() => {
			send({ type: "started" });
		},
		(error: unknown) => {
			const name = nameOf(error);
			// Our own pause ends a pending play with an AbortError.
			if (name !== "AbortError")
				send({
					type: name === "NotAllowedError" ? "blocked" : "failed",
				});
		}
	);
}

/** Lets go of an element whose load failed: it stays broken, so the next
 *  play makes a new one. */
function discardSong(): void {
	song?.removeEventListener("pause", onSongPause);
	song = undefined;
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
		event.target.closest(`[${CAROL_CONTROL}]`)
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

function run(effect: CarolEffect): void {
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
			ignore(writeStored("local", CAROL_STORAGE_KEY, ""));
			break;
		case "rememberOff":
			stoppedHere = true;
			ignore(writeStored("local", CAROL_STORAGE_KEY, STOPPED));
			for (const listener of stopListeners) listener();
			break;
	}
}

function send(event: CarolEvent): void {
	const before = carolState();
	const step = carolMachine.transition(before, event);
	setState(step.state);
	if (step.state.kind === "waiting" && before.kind !== "waiting")
		stopListening = listenForGesture();
	else if (before.kind === "waiting" && step.state.kind !== "waiting") {
		stopListening?.();
		stopListening = undefined;
	}
	for (const effect of step.effects) run(effect);
}

/** The theme is on. The music starts, unless the person stopped it before. */
export function enterCarol(): void {
	document.addEventListener("visibilitychange", onVisibility);
	if (isCarolStopped()) return;
	send({ type: document.hidden ? "enteredHidden" : "entered" });
}

/** The theme is off or gone. */
export function leaveCarol(): void {
	document.removeEventListener("visibilitychange", onVisibility);
	send({ type: "left" });
}

/** The play or stop press. */
export function toggleCarol(): void {
	send({ type: "pressed" });
}

function setLevel(volume: number): void {
	level = volume;
	if (song) song.volume = volume;
}

/** Lowers the carol while Santa speaks. */
export function duckCarol(): void {
	setLevel(DUCKED_VOLUME);
}

/** Brings the carol back to its own level. */
export function restoreCarol(): void {
	setLevel(CAROL_VOLUME);
}
