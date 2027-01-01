import { escapeHtml } from "../../emails/escape.ts";
import {
	LOCALE,
	SITE_TIMEZONE,
	utcFromLocal,
	zonedTime,
	zonedTimeZoneName,
} from "../time.ts";

import {
	fontFaces,
	type FontFace,
	KICKER_CSS,
	qrSvg,
	QR_CSS,
	RESET_CSS,
	WORDMARK,
} from "./slideBase.ts";

// The slide an event on the TV gets: the black TV look of the jfloor-tv-slides
// skill (the Coming up family), at 3840x2160. Self-contained: styles inline,
// fonts and picture as pack files (`assets/...`), the QR as inline SVG. Runs on
// the TV's Chrome 76 in a sandboxed frame: no flex gap, no inset, no scripts.
// Static, so the sync re-renders it at the event's start and end
// (lib/tv/eventSlideSource.ts).

/** What the slide shows. Text is raw: every string is escaped here. */
export type EventSlideContent = {
	name: string;
	description?: string | undefined;
	/** Off-site/partner venue; absent means J floor. */
	location?: string | undefined;
	/** Epoch ms; with `now` they pick the state. */
	startsAt: number;
	endsAt: number;
	startsAtLocal: string;
	endsAtLocal: string;
	/** The picture's pack path; absent shows the wordmark panel. */
	picture?: string | undefined;
	/** The fonts the page uses, each file in its own url (the pack's files, or any the caller names). */
	fonts: FontFace[];
	/** The event's registration page (its `link`); absent leaves the QR out. */
	signUpUrl?: string | undefined;
};

/** Names up to this long get the large size on two lines; longer ones three smaller lines. */
const SHORT_NAME_CHARS = 14;

export type EventPhase = "soon" | "live" | "past";

const KICKERS: Record<EventPhase, string> = {
	soon: "Coming up at J floor",
	live: "Happening now at J floor",
	past: "Past event at J floor",
};

const OFF_SITE_KICKER_PREFIX: Record<EventPhase, string> = {
	soon: "Coming up",
	live: "Happening now",
	past: "Past event",
};

function kickerText(phase: EventPhase, location: string | undefined): string {
	return location === undefined
		? KICKERS[phase]
		: `${OFF_SITE_KICKER_PREFIX[phase]} · ${escapeHtml(location)}`;
}

/** The event is on up to and including `endsAt` (`eventLive`): the past state starts this long after it. */
export const PAST_AFTER_MS = 1;

/** The first moment of the past state. */
export function pastFrom(endsAt: number): number {
	return endsAt + PAST_AFTER_MS;
}

/** Soon before the start; live up to and including the end (`eventLive`); past after. */
export function eventPhase(
	startsAt: number,
	endsAt: number,
	now: number
): EventPhase {
	if (now < startsAt) return "soon";
	return now < pastFrom(endsAt) ? "live" : "past";
}

/**
 * 200 px margins; a 1760 px square on the left, a 1480 px column on the
 * right: kicker, name, time and a short description on top, the QR (760 px,
 * about 24 cm on a 55 inch TV, so it scans from across the room) and "Sign up"
 * at the bottom. The QR's quiet zone is in the SVG, not in CSS padding. True black, light text, no gradient or opacity: on a TV, anything
 * lifted off #000 glows.
 */
const BASE_CSS = [
	...RESET_CSS,
	".slide{display:flex;align-items:center;width:3840px;height:2160px;padding:200px}",
	".visual{flex:none;width:1760px;height:1760px;overflow:hidden;border-radius:24px}",
	".visual img{display:block;width:100%;height:100%;object-fit:cover}",
	".logo{display:flex;align-items:center;justify-content:center;border:6px solid #e3dedb}",
	".logo svg{display:block;width:1200px;height:214px}",
	".text{display:flex;flex-direction:column;flex:1;min-width:0;height:1760px;margin-left:200px}",
	KICKER_CSS,
	".kicker{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
	'.name{margin-top:48px;font-family:"Azeret Mono",monospace;font-weight:500;line-height:1.1;display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word}',
	".name-short{font-size:160px;-webkit-line-clamp:2}",
	".name-long{font-size:112px;-webkit-line-clamp:3}",
	".when{margin-top:48px;font-size:80px;font-weight:700;line-height:1.3}",
	".description{margin-top:40px;font-size:52px;line-height:1.4;color:#cfc9c5;white-space:pre-line;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden;word-break:break-word}",
	".signup{display:flex;align-items:center;margin-top:auto;padding-top:40px}",
	...QR_CSS,
	".signup-label{margin-left:80px;font-size:96px;font-weight:700}",
].join("");

/** "Thu 1 Oct" in the value's own zone (the site's). */
function dayLabel(local: string): string {
	return new Intl.DateTimeFormat(LOCALE, {
		weekday: "short",
		day: "numeric",
		month: "short",
		timeZone: zonedTimeZoneName(local).unwrapOr(SITE_TIMEZONE),
	}).format(utcFromLocal(local));
}

/** "Thu 1 Oct, 18:00 to 22:00", or both days when it runs past midnight. */
export function eventWhen(startsAtLocal: string, endsAtLocal: string): string {
	const startDay = dayLabel(startsAtLocal);
	const endDay = dayLabel(endsAtLocal);
	const start = zonedTime(startsAtLocal);
	const end = zonedTime(endsAtLocal);
	return startDay === endDay
		? `${startDay}, ${start} to ${end}`
		: `${startDay}, ${start} to ${endDay}, ${end}`;
}

// dry-ignore -- same undefined-or-markup ternary as refreshedLabel in the analytics view, but one draws the slide's picture and the other words a refresh time
function visual(picture: string | undefined): string {
	return picture === undefined
		? `<div class="visual logo">${WORDMARK}</div>`
		: `<div class="visual"><img src="${escapeHtml(picture)}" alt=""></div>`;
}

// dry-ignore -- same undefined-or-markup ternary as refreshedLabel in the analytics view, but one renders the slide QR and the other words a refresh time
function signUp(url: string | undefined): string {
	return url === undefined
		? ""
		: `<div class="signup"><div class="qr">${qrSvg(url)}</div><p class="signup-label">Sign up</p></div>`;
}

/**
 * The event's slide page in its state at `now`. Pure: same content and
 * state, same bytes (the render skips an unchanged page). A past event has
 * no QR: signing up for it is over.
 */
export function eventSlideHtml(
	content: EventSlideContent,
	now: number
): string {
	const phase = eventPhase(content.startsAt, content.endsAt, now);
	const size =
		content.name.length <= SHORT_NAME_CHARS ? "name-short" : "name-long";
	const description =
		content.description === undefined
			? ""
			: `<p class="description">${escapeHtml(content.description)}</p>`;
	return [
		"<!doctype html>",
		'<html lang="en">',
		'<head><meta charset="utf-8">',
		`<style>${fontFaces(content.fonts)}${BASE_CSS}</style>`,
		"</head>",
		'<body><main class="slide">',
		visual(content.picture),
		'<section class="text">',
		`<p class="kicker">${kickerText(phase, content.location)}</p>`,
		`<h1 class="name ${size}">${escapeHtml(content.name)}</h1>`,
		`<p class="when">${escapeHtml(eventWhen(content.startsAtLocal, content.endsAtLocal))}</p>`,
		description,
		signUp(phase === "past" ? undefined : content.signUpUrl),
		"</section></main></body></html>",
		"",
	].join("\n");
}
