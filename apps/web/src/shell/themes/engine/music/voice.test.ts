// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FakeAudio, made } from "./testAudio.ts";

type Player = typeof import("./player.ts");

const TRACK = "/music/track-one.mp3";
const VOICE = "/music/voice.mp3";

let player: Player;
let voice: ReturnType<typeof import("./voice.ts").createVoice>;
/** Ends the theme's music, as the theme's cleanup does. */
let leave: () => void = stopNothing;

function stopNothing(): void {
	// Nothing is playing before the first theme enters.
}

/** Starts the theme's music with its recording. */
function enter(): void {
	leave = player.playMusic(TRACK);
}

/** The voice's element: the one made for the voice recording. */
function speaker(): FakeAudio {
	const found = made.find((audio) => audio.source === VOICE);
	if (!found) throw new Error("no voice audio made");
	return found;
}

/** The music's element: the one made for its recording. */
function song(): FakeAudio {
	const found = made.find((audio) => audio.source === TRACK);
	if (!found) throw new Error("no music audio made");
	return found;
}

function flush(): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, 0);
	});
}

beforeEach(async () => {
	vi.resetModules();
	localStorage.clear();
	made.length = 0;
	vi.stubGlobal("Audio", FakeAudio);
	const { createVoice } = await import("./voice.ts");
	player = await import("./player.ts");
	voice = createVoice(VOICE);
});

afterEach(() => {
	leave();
	leave = stopNothing;
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("speaking", () => {
	it("plays the voice once, at 0.8 volume", () => {
		voice.speak();
		expect(speaker().play).toHaveBeenCalledTimes(1);
		expect(speaker().volume).toBeCloseTo(0.8);
	});

	it("lowers the music while the voice speaks, and restores it when the voice ends", async () => {
		enter();
		voice.speak();
		expect(song().volume).toBeCloseTo(0.15);
		speaker().dispatchEvent(new Event("ended"));
		expect(song().volume).toBeCloseTo(0.5);
		await flush();
	});

	it("starts again on a second door while the voice speaks", () => {
		voice.speak();
		speaker().currentTime = 4;
		voice.speak();
		expect(speaker().play).toHaveBeenCalledTimes(2);
		expect(speaker().currentTime).toBe(0);
	});

	it("stays silent while the person has the music stopped", () => {
		localStorage.setItem(player.MUSIC_STORAGE_KEY, "off");
		voice.speak();
		expect(made).toHaveLength(0);
	});

	it("ignores a refused play, and brings the music back to its level", async () => {
		enter();
		voice.speak();
		speaker().attempts.at(0)?.reject(new Error("refused"));
		await flush();
		expect(song().volume).toBeCloseTo(0.5);
	});
});

describe("the first gesture", () => {
	it("starts the voice muted, stops it at once, and unmutes it", () => {
		const stop = voice.arm();
		document.body.click();
		expect(speaker().mutedWhenPlayed).toEqual([true]);
		expect(speaker().pause).toHaveBeenCalledTimes(1);
		expect(speaker().currentTime).toBe(0);
		expect(speaker().muted).toBe(false);
		stop();
	});

	it("unlocks on a key press too", () => {
		const stop = voice.arm();
		document.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
		expect(speaker().play).toHaveBeenCalledTimes(1);
		stop();
	});

	it("unlocks once per page load", () => {
		const stop = voice.arm();
		document.body.click();
		document.body.click();
		expect(speaker().play).toHaveBeenCalledTimes(1);
		stop();
	});

	it("does not unlock while the person has the music stopped", () => {
		localStorage.setItem(player.MUSIC_STORAGE_KEY, "off");
		const stop = voice.arm();
		document.body.click();
		expect(made).toHaveLength(0);
		stop();
	});

	it("does not lower the music", () => {
		enter();
		const stop = voice.arm();
		document.body.click();
		expect(song().volume).toBeCloseTo(0.5);
		stop();
	});

	it("stops listening once the theme goes off, before any gesture", () => {
		const stop = voice.arm();
		stop();
		document.body.click();
		expect(made).toHaveLength(0);
	});
});

describe("silencing the voice", () => {
	it("stops the voice and brings the music back to its level", () => {
		enter();
		voice.speak();
		expect(song().volume).toBeCloseTo(0.15);
		voice.silence();
		expect(speaker().pause).toHaveBeenCalledTimes(1);
		expect(song().volume).toBeCloseTo(0.5);
	});
});

describe("a stop of the music", () => {
	it("silences the voice at once, in the middle of its line", () => {
		enter();
		voice.speak();
		player.toggleMusic();
		expect(speaker().pause).toHaveBeenCalledTimes(1);
		expect(song().volume).toBeCloseTo(0.5);
	});

	it("keeps it silent when storage is blocked", () => {
		vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
			throw new Error("blocked");
		});
		enter();
		player.toggleMusic();
		voice.speak();
		expect(made.filter((audio) => audio.source === VOICE)).toEqual([]);
	});
});

describe("a load that fails", () => {
	it("drops the voice's broken element, so the next door makes a new one", async () => {
		voice.speak();
		speaker()
			.attempts.at(0)
			?.reject(new DOMException("test", "NotSupportedError"));
		await flush();
		voice.speak();
		expect(made).toHaveLength(2);
		expect(made.at(1)?.play).toHaveBeenCalledTimes(1);
	});

	it("keeps its element when the browser only refuses the play", async () => {
		voice.speak();
		speaker()
			.attempts.at(0)
			?.reject(new DOMException("test", "NotAllowedError"));
		await flush();
		voice.speak();
		expect(made).toHaveLength(1);
	});

	it("unlocks the new element at the next gesture", async () => {
		const stop = voice.arm();
		document.body.click();
		voice.speak();
		speaker()
			.attempts.at(-1)
			?.reject(new DOMException("test", "NotSupportedError"));
		await flush();
		document.body.click();
		expect(made).toHaveLength(2);
		expect(made.at(1)?.mutedWhenPlayed).toEqual([true]);
		stop();
	});
});
