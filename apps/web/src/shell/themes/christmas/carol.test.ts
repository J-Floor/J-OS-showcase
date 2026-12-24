// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type Attempt, FakeAudio, made } from "./testAudio.ts";

type Carol = typeof import("./carol.ts");

let carol: Carol;

/** The carol's element: the first one made. */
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
	carol = await import("./carol.ts");
});

afterEach(() => {
	carol.leaveCarol();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	Reflect.deleteProperty(document, "hidden");
});

describe("entering the theme", () => {
	it("starts the carol without a press", () => {
		carol.enterCarol();
		expect(made).toHaveLength(1);
		expect(song().play).toHaveBeenCalledTimes(1);
		expect(carol.isCarolOn()).toBe(true);
	});

	it("keeps the carol silent when the person stopped it", () => {
		localStorage.setItem(carol.CAROL_STORAGE_KEY, "off");
		carol.enterCarol();
		expect(made).toHaveLength(0);
		expect(carol.isCarolOn()).toBe(false);
	});

	it("makes no Audio before the first play", () => {
		carol.leaveCarol();
		expect(made).toHaveLength(0);
		carol.toggleCarol();
		expect(made).toHaveLength(1);
		expect(song().play).toHaveBeenCalledTimes(1);
	});

	it("loops the carol at half volume from its own recording", () => {
		carol.enterCarol();
		expect(song().loop).toBe(true);
		expect(song().volume).toBeCloseTo(0.5);
		expect(song().source).toContain("carol");
	});
});

describe("when the browser wants a click first", () => {
	it("waits on a NotAllowedError, and the next click plays", async () => {
		carol.enterCarol();
		settle(0).reject(domError("NotAllowedError"));
		await flush();
		expect(carol.isCarolOn()).toBe(false);
		document.body.click();
		expect(song().play).toHaveBeenCalledTimes(2);
		expect(carol.isCarolOn()).toBe(true);
	});

	it("does not take a click on the carol's own control as a gesture", async () => {
		carol.enterCarol();
		settle(0).reject(domError("NotAllowedError"));
		await flush();
		const control = document.createElement("button");
		control.setAttribute("data-carol-control", "");
		document.body.append(control);
		control.click();
		control.remove();
		expect(song().play).toHaveBeenCalledTimes(1);
		expect(carol.isCarolOn()).toBe(false);
	});

	it("plays once on a press while waiting, and does not pause", async () => {
		carol.enterCarol();
		settle(0).reject(domError("NotAllowedError"));
		await flush();
		carol.toggleCarol();
		expect(song().play).toHaveBeenCalledTimes(2);
		expect(song().pause).not.toHaveBeenCalled();
		expect(localStorage.getItem(carol.CAROL_STORAGE_KEY)).not.toBe("off");
	});

	it("starts on a key press as well as a click", async () => {
		carol.enterCarol();
		settle(0).reject(domError("NotAllowedError"));
		await flush();
		document.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
		expect(song().play).toHaveBeenCalledTimes(2);
	});
});

describe("stopping and starting", () => {
	it("remembers a stop, and a play clears it", async () => {
		carol.enterCarol();
		settle(0).resolve();
		await flush();
		carol.toggleCarol();
		expect(song().pause).toHaveBeenCalledTimes(1);
		expect(localStorage.getItem(carol.CAROL_STORAGE_KEY)).toBe("off");
		carol.toggleCarol();
		expect(song().play).toHaveBeenCalledTimes(2);
		expect(localStorage.getItem(carol.CAROL_STORAGE_KEY)).not.toBe("off");
		expect(carol.isCarolOn()).toBe(true);
	});

	it("ignores an AbortError that a pause left behind", async () => {
		carol.enterCarol();
		carol.toggleCarol();
		carol.toggleCarol();
		settle(0).reject(domError("AbortError"));
		await flush();
		expect(carol.isCarolOn()).toBe(true);
	});

	it("goes silent on any other failure", async () => {
		carol.enterCarol();
		settle(0).reject(domError("NotSupportedError"));
		await flush();
		expect(carol.isCarolOn()).toBe(false);
		document.body.click();
		expect(song().play).toHaveBeenCalledTimes(1);
	});

	it("pauses when the theme goes off", async () => {
		carol.enterCarol();
		settle(0).resolve();
		await flush();
		carol.leaveCarol();
		expect(song().pause).toHaveBeenCalledTimes(1);
		expect(carol.isCarolOn()).toBe(false);
	});
});

describe("a load that fails", () => {
	it("drops the broken element, so the next press makes a new one", async () => {
		carol.enterCarol();
		const broken = song();
		settle(0).reject(domError("NotSupportedError"));
		await flush();
		carol.toggleCarol();
		expect(made).toHaveLength(2);
		expect(made.at(1)?.play).toHaveBeenCalledTimes(1);
		broken.dispatchEvent(new Event("pause"));
		expect(carol.isCarolOn()).toBe(true);
	});

	it("keeps the element, and its place in the song, on an outside pause", async () => {
		carol.enterCarol();
		settle(0).resolve();
		await flush();
		song().paused = true;
		song().dispatchEvent(new Event("pause"));
		carol.toggleCarol();
		expect(made).toHaveLength(1);
	});
});

describe("isCarolStopped", () => {
	it("says stopped after a stop, even when storage is blocked", () => {
		vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
			throw new Error("blocked");
		});
		expect(carol.isCarolStopped()).toBe(false);
		carol.enterCarol();
		carol.toggleCarol();
		expect(carol.isCarolStopped()).toBe(true);
		carol.toggleCarol();
		expect(carol.isCarolStopped()).toBe(false);
	});

	it("reads a stop from an earlier page load", () => {
		localStorage.setItem(carol.CAROL_STORAGE_KEY, "off");
		expect(carol.isCarolStopped()).toBe(true);
	});
});

describe("volume for Santa", () => {
	it("lowers the carol while Santa speaks, and restores it", () => {
		carol.enterCarol();
		carol.duckCarol();
		expect(song().volume).toBeCloseTo(0.15);
		carol.restoreCarol();
		expect(song().volume).toBeCloseTo(0.5);
	});

	it("applies a lowered level to the carol made later", () => {
		carol.duckCarol();
		carol.enterCarol();
		expect(song().volume).toBeCloseTo(0.15);
	});
});

describe("the page being hidden", () => {
	it("does not play when the page is already hidden", () => {
		setHidden(true);
		carol.enterCarol();
		expect(made).toHaveLength(0);
		expect(carol.isCarolOn()).toBe(false);
	});

	it("plays once shown, when the theme was entered hidden", () => {
		setHidden(true);
		carol.enterCarol();
		setHidden(false);
		expect(song().play).toHaveBeenCalledTimes(1);
		expect(carol.isCarolOn()).toBe(true);
	});

	it("waits for a click when the play after a hidden entry is blocked", async () => {
		setHidden(true);
		carol.enterCarol();
		setHidden(false);
		settle(0).reject(domError("NotAllowedError"));
		await flush();
		document.body.click();
		expect(song().play).toHaveBeenCalledTimes(2);
	});

	it("stays silent when shown, if the person had stopped the music", () => {
		localStorage.setItem(carol.CAROL_STORAGE_KEY, "off");
		setHidden(true);
		carol.enterCarol();
		setHidden(false);
		expect(made).toHaveLength(0);
	});

	it("pauses when hidden, and plays again when shown", async () => {
		carol.enterCarol();
		settle(0).resolve();
		await flush();
		setHidden(true);
		expect(song().pause).toHaveBeenCalledTimes(1);
		expect(carol.isCarolOn()).toBe(false);
		setHidden(false);
		expect(song().play).toHaveBeenCalledTimes(2);
		expect(carol.isCarolOn()).toBe(true);
	});

	it("listens to visibility only while the theme is on", () => {
		const added = vi.spyOn(document, "addEventListener");
		const removed = vi.spyOn(document, "removeEventListener");
		carol.enterCarol();
		carol.leaveCarol();
		const listener = added.mock.calls.find(
			([type]) => type === "visibilitychange"
		)?.[1];
		expect(listener).toBeDefined();
		expect(removed).toHaveBeenCalledWith("visibilitychange", listener);
	});
});

describe("a pause from outside the app", () => {
	it("sends the carol to silent when something else pauses it", async () => {
		carol.enterCarol();
		settle(0).resolve();
		await flush();
		expect(carol.isCarolOn()).toBe(true);
		song().paused = true;
		song().dispatchEvent(new Event("pause"));
		expect(carol.isCarolOn()).toBe(false);
	});

	it("ignores the pause event of its own stop, once play has begun again", async () => {
		carol.enterCarol();
		settle(0).resolve();
		await flush();
		carol.toggleCarol();
		carol.toggleCarol();
		song().dispatchEvent(new Event("pause"));
		expect(carol.isCarolOn()).toBe(true);
	});
});
