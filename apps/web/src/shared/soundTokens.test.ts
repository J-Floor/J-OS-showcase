import { expect, onTestFinished, test, vi } from "vitest";

import { playSound, wearSounds } from "./soundTokens.ts";

function wear(sounds: Parameters<typeof wearSounds>[0]) {
	const off = wearSounds(sounds);
	onTestFinished(off);
	return off;
}

test("with no set worn, a sound is silent", () => {
	const played = vi.fn();
	const off = wear({ doorOpened: played });
	off();
	expect(() => {
		playSound("doorOpened");
	}).not.toThrow();
	expect(played).not.toHaveBeenCalled();
});

test("a worn set plays its token once per call", () => {
	const played = vi.fn();
	wear({ doorOpened: played });
	playSound("doorOpened");
	playSound("doorOpened");
	expect(played).toHaveBeenCalledTimes(2);
});

test("a token the worn set lacks is silent", () => {
	const played = vi.fn();
	wear({ doorOpened: played });
	expect(() => {
		playSound("doorOpened");
	}).not.toThrow();
	expect(played).toHaveBeenCalledTimes(1);
	wear({});
	expect(() => {
		playSound("doorOpened");
	}).not.toThrow();
	expect(played).toHaveBeenCalledTimes(1);
});

test("the last set put on wins, and taking off the earlier one leaves it on", () => {
	const earlier = vi.fn();
	const later = vi.fn();
	const offEarlier = wear({ doorOpened: earlier });
	wear({ doorOpened: later });
	playSound("doorOpened");
	expect(earlier).not.toHaveBeenCalled();
	expect(later).toHaveBeenCalledTimes(1);
	offEarlier();
	playSound("doorOpened");
	expect(earlier).not.toHaveBeenCalled();
	expect(later).toHaveBeenCalledTimes(2);
});

test("after taking the worn set off, sounds are silent", () => {
	const played = vi.fn();
	const off = wear({ doorOpened: played });
	playSound("doorOpened");
	off();
	playSound("doorOpened");
	expect(played).toHaveBeenCalledTimes(1);
});

test("a throwing sound is contained and the next call still plays", () => {
	const played = vi.fn();
	let shouldThrow = true;
	wear({
		doorOpened: () => {
			if (shouldThrow) throw new Error("sound failed");
			played();
		},
	});
	expect(() => {
		playSound("doorOpened");
	}).not.toThrow();
	shouldThrow = false;
	playSound("doorOpened");
	expect(played).toHaveBeenCalledTimes(1);
});
