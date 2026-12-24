// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FakeAudio, made } from "./testAudio.ts";

type Santa = typeof import("./santa.ts");
type Carol = typeof import("./carol.ts");

let santa: Santa;
let carol: Carol;

/** Santa's element: the one made for `santa.mp3`. */
function speaker(): FakeAudio {
	const found = made.find((audio) => audio.source.includes("santa"));
	if (!found) throw new Error("no Santa audio made");
	return found;
}

/** The carol's element: the one made for `carol.mp3`. */
function song(): FakeAudio {
	const found = made.find((audio) => audio.source.includes("carol"));
	if (!found) throw new Error("no carol audio made");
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
	santa = await import("./santa.ts");
	carol = await import("./carol.ts");
});

afterEach(() => {
	carol.leaveCarol();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("cheer", () => {
	it("plays Santa once, at 0.8 volume", () => {
		santa.cheer();
		expect(speaker().play).toHaveBeenCalledTimes(1);
		expect(speaker().volume).toBeCloseTo(0.8);
	});

	it("lowers the carol while Santa speaks, and restores it when Santa ends", async () => {
		carol.enterCarol();
		santa.cheer();
		expect(song().volume).toBeCloseTo(0.15);
		speaker().dispatchEvent(new Event("ended"));
		expect(song().volume).toBeCloseTo(0.5);
		await flush();
	});

	it("starts again on a second door while Santa speaks", () => {
		santa.cheer();
		speaker().currentTime = 4;
		santa.cheer();
		expect(speaker().play).toHaveBeenCalledTimes(2);
		expect(speaker().currentTime).toBe(0);
	});

	it("stays silent while the person has the music stopped", () => {
		localStorage.setItem(carol.CAROL_STORAGE_KEY, "off");
		santa.cheer();
		expect(made).toHaveLength(0);
	});

	it("ignores a refused play, and brings the carol back to its level", async () => {
		carol.enterCarol();
		santa.cheer();
		speaker().attempts.at(0)?.reject(new Error("refused"));
		await flush();
		expect(song().volume).toBeCloseTo(0.5);
	});
});

describe("the first gesture", () => {
	it("starts Santa muted, stops him at once, and unmutes him", () => {
		const stop = santa.armSanta();
		document.body.click();
		expect(speaker().mutedWhenPlayed).toEqual([true]);
		expect(speaker().pause).toHaveBeenCalledTimes(1);
		expect(speaker().currentTime).toBe(0);
		expect(speaker().muted).toBe(false);
		stop();
	});

	it("unlocks on a key press too", () => {
		const stop = santa.armSanta();
		document.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
		expect(speaker().play).toHaveBeenCalledTimes(1);
		stop();
	});

	it("unlocks once per page load", () => {
		const stop = santa.armSanta();
		document.body.click();
		document.body.click();
		expect(speaker().play).toHaveBeenCalledTimes(1);
		stop();
	});

	it("does not unlock while the person has the music stopped", () => {
		localStorage.setItem(carol.CAROL_STORAGE_KEY, "off");
		const stop = santa.armSanta();
		document.body.click();
		expect(made).toHaveLength(0);
		stop();
	});

	it("does not lower the carol", () => {
		carol.enterCarol();
		const stop = santa.armSanta();
		document.body.click();
		expect(song().volume).toBeCloseTo(0.5);
		stop();
	});

	it("stops listening once the theme goes off, before any gesture", () => {
		const stop = santa.armSanta();
		stop();
		document.body.click();
		expect(made).toHaveLength(0);
	});
});

describe("silencing Santa", () => {
	it("stops Santa and brings the carol back to its level", () => {
		carol.enterCarol();
		santa.cheer();
		expect(song().volume).toBeCloseTo(0.15);
		santa.silenceSanta();
		expect(speaker().pause).toHaveBeenCalledTimes(1);
		expect(song().volume).toBeCloseTo(0.5);
	});
});

describe("a stop of the music", () => {
	it("silences Santa at once, in the middle of his line", () => {
		carol.enterCarol();
		santa.cheer();
		carol.toggleCarol();
		expect(speaker().pause).toHaveBeenCalledTimes(1);
		expect(song().volume).toBeCloseTo(0.5);
	});

	it("keeps him silent when storage is blocked", () => {
		vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
			throw new Error("blocked");
		});
		carol.enterCarol();
		carol.toggleCarol();
		santa.cheer();
		expect(made.filter((audio) => audio.source.includes("santa"))).toEqual(
			[]
		);
	});
});

describe("a load that fails", () => {
	it("drops Santa's broken element, so the next door makes a new one", async () => {
		santa.cheer();
		speaker()
			.attempts.at(0)
			?.reject(new DOMException("test", "NotSupportedError"));
		await flush();
		santa.cheer();
		expect(made).toHaveLength(2);
		expect(made.at(1)?.play).toHaveBeenCalledTimes(1);
	});

	it("keeps his element when the browser only refuses the play", async () => {
		santa.cheer();
		speaker()
			.attempts.at(0)
			?.reject(new DOMException("test", "NotAllowedError"));
		await flush();
		santa.cheer();
		expect(made).toHaveLength(1);
	});

	it("unlocks the new element at the next gesture", async () => {
		const stop = santa.armSanta();
		document.body.click();
		santa.cheer();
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
