// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type Attempt, FakeAudio, made } from "./testAudio.ts";

type Player = typeof import("./player.ts");

let player: Player;

const TRACK = "/music/track-one.mp3";
const SECOND = "/music/track-two.mp3";
/** Ends the theme's music, as the theme's cleanup does. */
let leave: () => void = stopNothing;

function stopNothing(): void {
	// Nothing is playing before the first theme enters.
}

/** Starts the theme's music with the first recording. */
function enter(): void {
	leave = player.playMusic(TRACK);
}

/** The music's element: the first one made. */
function song(): FakeAudio {
	const first = made.at(0);
	if (!first) throw new Error("no audio made");
	return first;
}

function settle(index: number): Attempt {
	const attempt = song().attempts.at(index);
	if (!attempt) throw new Error(`no play attempt ${index}`);
	return attempt;
}

function flush(): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, 0);
	});
}

/** Shows or hides the page, the way the browser does. */
function setHidden(isHidden: boolean): void {
	Object.defineProperty(document, "hidden", {
		configurable: true,
		get: () => isHidden,
	});
	document.dispatchEvent(new Event("visibilitychange"));
}

function domError(name: string): DOMException {
	return new DOMException("settled by the test", name);
}

beforeEach(async () => {
	vi.resetModules();
	localStorage.clear();
	made.length = 0;
	vi.stubGlobal("Audio", FakeAudio);
	player = await import("./player.ts");
});

afterEach(() => {
	leave();
	leave = stopNothing;
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	Reflect.deleteProperty(document, "hidden");
});

describe("entering the theme", () => {
	it("starts the music without a press", () => {
		enter();
		expect(made).toHaveLength(1);
		expect(song().play).toHaveBeenCalledTimes(1);
		expect(player.isMusicOn()).toBe(true);
	});

	it("keeps the music silent when the person stopped it", () => {
		localStorage.setItem(player.MUSIC_STORAGE_KEY, "off");
		enter();
		expect(made).toHaveLength(0);
		expect(player.isMusicOn()).toBe(false);
	});

	it("makes no Audio before the first play", () => {
		localStorage.setItem(player.MUSIC_STORAGE_KEY, "off");
		enter();
		expect(made).toHaveLength(0);
		player.toggleMusic();
		expect(made).toHaveLength(1);
		expect(song().play).toHaveBeenCalledTimes(1);
	});

	it("shows music only while a recording is on show", () => {
		expect(player.hasMusic()).toBe(false);
		enter();
		expect(player.hasMusic()).toBe(true);
		leave();
		expect(player.hasMusic()).toBe(false);
	});

	it("does not play on a press when no recording is on show", () => {
		player.toggleMusic();
		expect(made).toHaveLength(0);
		expect(localStorage.getItem(player.MUSIC_STORAGE_KEY)).toBeNull();
	});

	it("loops the music at half volume from its own recording", () => {
		enter();
		expect(song().loop).toBe(true);
		expect(song().volume).toBeCloseTo(0.5);
		expect(song().source).toBe(TRACK);
	});
});

describe("when the browser wants a click first", () => {
	it("waits on a NotAllowedError, and the next click plays", async () => {
		enter();
		settle(0).reject(domError("NotAllowedError"));
		await flush();
		expect(player.isMusicOn()).toBe(false);
		document.body.click();
		expect(song().play).toHaveBeenCalledTimes(2);
		expect(player.isMusicOn()).toBe(true);
	});

	it("does not take a click on the music's own control as a gesture", async () => {
		enter();
		settle(0).reject(domError("NotAllowedError"));
		await flush();
		const control = document.createElement("button");
		control.setAttribute("data-music-control", "");
		document.body.append(control);
		control.click();
		control.remove();
		expect(song().play).toHaveBeenCalledTimes(1);
		expect(player.isMusicOn()).toBe(false);
	});

	it("plays once on a press while waiting, and does not pause", async () => {
		enter();
		settle(0).reject(domError("NotAllowedError"));
		await flush();
		player.toggleMusic();
		expect(song().play).toHaveBeenCalledTimes(2);
		expect(song().pause).not.toHaveBeenCalled();
		expect(localStorage.getItem(player.MUSIC_STORAGE_KEY)).not.toBe("off");
	});

	it("starts on a key press as well as a click", async () => {
		enter();
		settle(0).reject(domError("NotAllowedError"));
		await flush();
		document.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
		expect(song().play).toHaveBeenCalledTimes(2);
	});
});

describe("stopping and starting", () => {
	it("remembers a stop, and a play clears it", async () => {
		enter();
		settle(0).resolve();
		await flush();
		player.toggleMusic();
		expect(song().pause).toHaveBeenCalledTimes(1);
		expect(localStorage.getItem(player.MUSIC_STORAGE_KEY)).toBe("off");
		player.toggleMusic();
		expect(song().play).toHaveBeenCalledTimes(2);
		expect(localStorage.getItem(player.MUSIC_STORAGE_KEY)).not.toBe("off");
		expect(player.isMusicOn()).toBe(true);
	});

	it("ignores an AbortError that a pause left behind", async () => {
		enter();
		player.toggleMusic();
		player.toggleMusic();
		settle(0).reject(domError("AbortError"));
		await flush();
		expect(player.isMusicOn()).toBe(true);
	});

	it("goes silent on any other failure", async () => {
		enter();
		settle(0).reject(domError("NotSupportedError"));
		await flush();
		expect(player.isMusicOn()).toBe(false);
		document.body.click();
		expect(song().play).toHaveBeenCalledTimes(1);
	});

	it("pauses when the theme goes off", async () => {
		enter();
		settle(0).resolve();
		await flush();
		leave();
		expect(song().pause).toHaveBeenCalledTimes(1);
		expect(player.isMusicOn()).toBe(false);
	});
});

describe("a load that fails", () => {
	it("drops the broken element, so the next press makes a new one", async () => {
		enter();
		const broken = song();
		settle(0).reject(domError("NotSupportedError"));
		await flush();
		player.toggleMusic();
		expect(made).toHaveLength(2);
		expect(made.at(1)?.play).toHaveBeenCalledTimes(1);
		broken.dispatchEvent(new Event("pause"));
		expect(player.isMusicOn()).toBe(true);
	});

	it("swaps the recording on a second address, and keeps the playing state", async () => {
		enter();
		settle(0).resolve();
		await flush();
		leave();
		leave = player.playMusic(SECOND);
		expect(made).toHaveLength(2);
		expect(made.at(1)?.source).toBe(SECOND);
		expect(made.at(1)?.play).toHaveBeenCalledTimes(1);
		expect(song().pause).toHaveBeenCalledTimes(1);
		expect(player.isMusicOn()).toBe(true);
		made.at(1)?.attempts.at(0)?.resolve();
		await flush();
		expect(player.isMusicOn()).toBe(true);
	});

	it("ignores a late refusal of the recording it replaced", async () => {
		enter();
		leave();
		leave = player.playMusic(SECOND);
		made.at(1)?.attempts.at(0)?.resolve();
		await flush();
		settle(0).reject(new DOMException("", "NotSupportedError"));
		await flush();
		expect(player.isMusicOn()).toBe(true);
	});

	it("keeps a stop through a second address, and plays the new one on a press", async () => {
		enter();
		settle(0).resolve();
		await flush();
		player.toggleMusic();
		leave();
		leave = player.playMusic(SECOND);
		expect(made).toHaveLength(1);
		expect(player.isMusicOn()).toBe(false);
		player.toggleMusic();
		expect(made).toHaveLength(2);
		expect(made.at(1)?.source).toBe(SECOND);
		expect(made.at(1)?.play).toHaveBeenCalledTimes(1);
	});

	it("keeps a stop across events: a new theme with music stays silent", async () => {
		enter();
		settle(0).resolve();
		await flush();
		player.toggleMusic();
		leave();
		leave = player.playMusic(SECOND);
		expect(made).toHaveLength(1);
		expect(player.isMusicOn()).toBe(false);
		expect(localStorage.getItem(player.MUSIC_STORAGE_KEY)).toBe("off");
	});

	it("keeps the element, and its place in the song, on an outside pause", async () => {
		enter();
		settle(0).resolve();
		await flush();
		song().paused = true;
		song().dispatchEvent(new Event("pause"));
		player.toggleMusic();
		expect(made).toHaveLength(1);
	});
});

describe("isMusicStopped", () => {
	it("says stopped after a stop, even when storage is blocked", () => {
		vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
			throw new Error("blocked");
		});
		expect(player.isMusicStopped()).toBe(false);
		enter();
		player.toggleMusic();
		expect(player.isMusicStopped()).toBe(true);
		player.toggleMusic();
		expect(player.isMusicStopped()).toBe(false);
	});

	it("reads a stop from an earlier page load", () => {
		localStorage.setItem(player.MUSIC_STORAGE_KEY, "off");
		expect(player.isMusicStopped()).toBe(true);
	});
});

describe("volume for the voice", () => {
	it("lowers the music while the voice speaks, and restores it", () => {
		enter();
		player.duckMusic();
		expect(song().volume).toBeCloseTo(0.15);
		player.restoreMusic();
		expect(song().volume).toBeCloseTo(0.5);
	});

	it("applies a lowered level to the music made later", () => {
		player.duckMusic();
		enter();
		expect(song().volume).toBeCloseTo(0.15);
	});
});

describe("the page being hidden", () => {
	it("does not play when the page is already hidden", () => {
		setHidden(true);
		enter();
		expect(made).toHaveLength(0);
		expect(player.isMusicOn()).toBe(false);
	});

	it("plays once shown, when the theme was entered hidden", () => {
		setHidden(true);
		enter();
		setHidden(false);
		expect(song().play).toHaveBeenCalledTimes(1);
		expect(player.isMusicOn()).toBe(true);
	});

	it("waits for a click when the play after a hidden entry is blocked", async () => {
		setHidden(true);
		enter();
		setHidden(false);
		settle(0).reject(domError("NotAllowedError"));
		await flush();
		document.body.click();
		expect(song().play).toHaveBeenCalledTimes(2);
	});

	it("stays silent when shown, if the person had stopped the music", () => {
		localStorage.setItem(player.MUSIC_STORAGE_KEY, "off");
		setHidden(true);
		enter();
		setHidden(false);
		expect(made).toHaveLength(0);
	});

	it("pauses when hidden, and plays again when shown", async () => {
		enter();
		settle(0).resolve();
		await flush();
		setHidden(true);
		expect(song().pause).toHaveBeenCalledTimes(1);
		expect(player.isMusicOn()).toBe(false);
		setHidden(false);
		expect(song().play).toHaveBeenCalledTimes(2);
		expect(player.isMusicOn()).toBe(true);
	});

	it("listens to visibility only while the theme is on", () => {
		const added = vi.spyOn(document, "addEventListener");
		const removed = vi.spyOn(document, "removeEventListener");
		enter();
		leave();
		const listener = added.mock.calls.find(
			([type]) => type === "visibilitychange"
		)?.[1];
		expect(listener).toBeDefined();
		expect(removed).toHaveBeenCalledWith("visibilitychange", listener);
	});
});

describe("a pause from outside the app", () => {
	it("sends the music to silent when something else pauses it", async () => {
		enter();
		settle(0).resolve();
		await flush();
		expect(player.isMusicOn()).toBe(true);
		song().paused = true;
		song().dispatchEvent(new Event("pause"));
		expect(player.isMusicOn()).toBe(false);
	});

	it("ignores the pause event of its own stop, once play has begun again", async () => {
		enter();
		settle(0).resolve();
		await flush();
		player.toggleMusic();
		player.toggleMusic();
		song().dispatchEvent(new Event("pause"));
		expect(player.isMusicOn()).toBe(true);
	});
});
