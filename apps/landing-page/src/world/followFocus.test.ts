import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { followFocus, scrollForTier } from "./followFocus.ts";
import { tiersOf } from "./mapStage.ts";
import { fullTimeline, mapFirstTimeline, phasesOf } from "./timeline.ts";

const VIEWPORT = 800;

let track: HTMLElement;
let release: () => void;
beforeEach(() => {
	vi.stubGlobal("scrollTo", vi.fn());
	vi.stubGlobal("requestAnimationFrame", (run: () => void) => {
		run();
		return 1;
	});
	document.body.innerHTML = `<div data-live><a href="#other">Other</a>
		<section data-partner-tier="0" style="opacity: 0"><a href="#one">One</a></section>
		<section data-partner-tier="1" style="opacity: 1"><a href="#two">Two</a></section></div>`;
	track = document.body.firstElementChild as HTMLElement;
	release = followFocus(track, () => fullTimeline);
});
afterEach(() => {
	release();
	vi.unstubAllGlobals();
	document.body.innerHTML = "";
});
it.each([
	["the sponsors", 0, fullTimeline, 0.5],
	["the event partners", 1, fullTimeline, 1],
	["the event partners, words after the track", 1, mapFirstTimeline, 1],
])("scrolls to where %s are up", (_name, tier, timeline, tiers) => {
	const track = { top: 2000, height: VIEWPORT * 14 };
	const top = scrollForTier(tier, track, VIEWPORT, timeline);
	const progress = (top - track.top) / (track.height - VIEWPORT);
	expect(tiersOf(phasesOf(progress, timeline).world)).toBeCloseTo(tiers);
});

function focus(link: string) {
	document.querySelector<HTMLElement>(`[href="#${link}"]`)?.focus();
}

it("scrolls to a partner that is not up yet when it gets the focus", () => {
	focus("one");
	expect(scrollTo).toHaveBeenCalledOnce();
});

it.each(["two", "other"])("stays where it is for the link %s", (link) => {
	focus(link);
	expect(scrollTo).not.toHaveBeenCalled();
});

it("stays where it is on the plain page", () => {
	delete track.dataset.live;
	focus("one");
	expect(scrollTo).not.toHaveBeenCalled();
});
