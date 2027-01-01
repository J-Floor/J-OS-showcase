import { Result } from "neverthrow";

import type { StoredMessage } from "../chat.ts";
import { CITED_MAX, type ChatSuggestion } from "../contract.ts";
import type { Found } from "../found.ts";
import type { KnownEvent } from "../pipeline/events.ts";
import { citedMessage } from "../pipeline/shared.ts";
import { sourceKey } from "../pipeline/sourceKey.ts";
import {
	isJfloor,
	isOurCity,
	matchPartnerVenue,
	mentionsJfloor,
	placeOf,
} from "../place.ts";

import {
	type EventStanding,
	pageEventOf,
	payloadOf,
	placeTextOf,
	type PageEvent,
} from "./jsonLdEvent.ts";
import { allowedUrl, fetchPage, parseUrl, type Fetcher } from "./web.ts";

/** What a site is: its name for the log, its hosts, and how its pages name an event. Everything else is shared. */
export type EventSite = {
	/** Shown in the log: "Luma pages could not be read". */
	name: string;
	/** The hosts of its event pages, https only. */
	pagesOn: readonly string[];
	/** The hosts its pictures come from. */
	picturesOn: readonly string[];
	/** The one address of a page, shared by every address of the same event. */
	sameLinkFor: (page: URL) => string;
};

/** What a site reads with: the known events, the clock, the stored messages, the internet and the log. */
type SiteDeps = {
	known: KnownEvent[];
	now: number;
	lookup: (ids: string[]) => StoredMessage[];
	fetcher: Fetcher;
	log: (message: string) => void;
	partnerVenues?: readonly string[] | undefined;
};

/** What a site did with the messages: the ones it read as an event (no other reader needs them), and the events it found. */
type SiteReading = { settled: Set<string>; found: Found[] };

/** Pages read per night and site; the rest fall back to the models. */
const PAGES_PER_NIGHT = 20;
const JFLOOR_SCORE_THRESHOLD = 0.5;
const WORD_BREAK = /[\s<>"'`“”„‘’«»]+/;
const SCHEME_PREFIX = /^[a-z][a-z\d+.-]*:\/\//i;
const OPENING = "([{*_~";
const CLOSING = ".,;:!?)]}*_~";
const SLASH = "/";

/** The word without the brackets before it and the punctuation after it, which a sentence puts around a link. */
function withoutSentenceMarks(word: string): string {
	let start = 0;
	let end = word.length;
	while (start < end && OPENING.includes(word.charAt(start))) start += 1;
	while (end > start && CLOSING.includes(word.charAt(end - 1))) end -= 1;
	return word.slice(start, end);
}

/** The path without the slashes at its end. */
export function withoutTrailingSlashes(path: string): string {
	let end = path.length;
	while (end > 0 && path.charAt(end - 1) === SLASH) end -= 1;
	return path.slice(0, end);
}

type Linked = { message: StoredMessage; links: string[] };

function textOf(message: StoredMessage): string {
	return `${message.text}\n${message.preview ?? ""}`;
}

/** A word read as a URL: without a scheme it is https, and the sentence's punctuation is left out. */
function wordAsUrl(word: string): URL | null {
	const bare = withoutSentenceMarks(word);
	return parseUrl(SCHEME_PREFIX.test(bare) ? bare : `https://${bare}`);
}

/** The site's own addresses linked in a text, each as the one address of its event, once, in order. */
export function eventLinksIn(text: string, site: EventSite): string[] {
	const links = new Set<string>();
	for (const word of text.split(WORD_BREAK)) {
		const url = wordAsUrl(word);
		const page = url === null ? null : allowedUrl(url, site.pagesOn);
		if (page !== null) links.add(site.sameLinkFor(page));
	}
	return [...links];
}

/** A page's event; a page that throws while it is read is a failure, not a crash. */
function readEventOf(
	html: string,
	picturesOn: readonly string[]
): Result<PageEvent | null, "unreadable"> {
	return Result.fromThrowable(
		() => pageEventOf(html, picturesOn),
		(): "unreadable" => "unreadable"
	)();
}

/** Each distinct link is read once, up to the nightly limit; a page that cannot be read counts as failed. */
async function readPages(
	linked: Linked[],
	site: EventSite,
	fetcher: Fetcher
): Promise<{ pages: Map<string, PageEvent | null>; failed: number }> {
	const pages = new Map<string, PageEvent | null>();
	let failed = 0;
	const distinct = new Set(linked.flatMap((item) => item.links));
	for (const link of distinct) {
		if (pages.size === PAGES_PER_NIGHT) {
			failed += 1;
			continue;
		}
		const page = await fetchPage(link, site.pagesOn, fetcher);
		const event = page.andThen((html) =>
			readEventOf(html, site.picturesOn)
		);
		if (event.isErr()) failed += 1;
		pages.set(link, event.unwrapOr(null));
	}
	return { pages, failed };
}

/** A page whose event has not ended yet. */
function isOpen(event: PageEvent, now: number): boolean {
	return (event.endsAt ?? event.startsAt) >= now;
}

/** Whether an earlier night settled that the event is at J floor, and no later message moved it. */
function wasOurs(earlier: KnownEvent | undefined): boolean {
	if (earlier === undefined || earlier.payload.placeUnknown === true)
		return false;
	const { atJfloorScore, place } = earlier.payload;
	if (place !== undefined) return isJfloor(place);
	return atJfloorScore >= JFLOOR_SCORE_THRESHOLD;
}

/** Ours here, partner when a local Zürich off-site venue, hidden when address is concealed, or elsewhere (online/non-Zürich) to drop. */
function standingOf(
	event: PageEvent,
	posts: StoredMessage[],
	earlier: KnownEvent | undefined
): EventStanding | "elsewhere" {
	const place = placeOf(event);
	if (place === "here") return "ours";
	if (place === "elsewhere") {
		if (event.isOnline === true) return "elsewhere";
		if (event.city !== undefined && !isOurCity(event.city))
			return "elsewhere";
		return "partner";
	}
	const isNamed = mentionsJfloor(
		[
			...posts.map((message) => textOf(message)),
			event.name,
			event.description ?? "",
		].join("\n")
	);
	return isNamed || wasOurs(earlier) ? "ours" : "unknown";
}

/** Every message about one link, oldest first: the ones an earlier night cited, and tonight's posts. */
function messagesAbout(
	posts: StoredMessage[],
	earlier: KnownEvent | undefined,
	lookup: SiteDeps["lookup"]
): StoredMessage[] {
	const all = [...lookup(earlier?.citedMessageIds ?? []), ...posts];
	return [...new Map(all.map((message) => [message.id, message])).values()]
		.sort((left, right) => left.sentAt - right.sentAt)
		.slice(-CITED_MAX);
}

/** The found event for one link, citing the messages about it. */
function foundOf(
	link: string,
	event: PageEvent,
	messages: StoredMessage[],
	reader: { site: EventSite; deps: SiteDeps; standing: EventStanding }
): Found {
	const { site, deps, standing } = reader;
	const key = sourceKey("event", [link]);
	const canonicalPartner =
		standing === "ours"
			? undefined
			: matchPartnerVenue(placeTextOf(event), deps.partnerVenues ?? []);
	const effectiveStanding: EventStanding =
		canonicalPartner === undefined ? standing : "partner";
	const payload = payloadOf(event, link, site.name, {
		standing: effectiveStanding,
		canonicalPlace: canonicalPartner,
	});
	const cited = messages.map((message) => citedMessage(message));
	const suggestion: ChatSuggestion = {
		kind: "event",
		sourceKey: key,
		confidence: 1,
		citedMessages: cited,
		payload,
	};
	return {
		suggestion,
		known: {
			sourceKey: key,
			postedAt: deps.now,
			confidence: 1,
			payload,
			baseKind: payload.eventKind,
			citedMessageIds: cited.map((item) => item.messageId),
		},
		...(event.image !== undefined && {
			cover: { url: event.image, hosts: site.picturesOn },
		}),
	};
}

/** Reads the event pages of one site in the batch and turns the open events that belong in the app into found events. */
export async function readSite(
	site: EventSite,
	messages: StoredMessage[],
	deps: SiteDeps
): Promise<SiteReading> {
	const linked = messages.map((message) => ({
		message,
		links: eventLinksIn(textOf(message), site),
	}));
	const { pages, failed } = await readPages(linked, site, deps.fetcher);
	if (failed > 0) deps.log(`${failed} ${site.name} pages could not be read`);
	const settled = new Set<string>();
	const found: Found[] = [];
	for (const [link, event] of pages) {
		if (event === null) continue;
		const posts = linked
			.filter((item) => item.links.includes(link))
			.map((item) => item.message);
		for (const message of posts) settled.add(message.id);
		const key = sourceKey("event", [link]);
		const earlier = deps.known.find((entry) => entry.sourceKey === key);
		const standing = standingOf(event, posts, earlier);
		if (isOpen(event, deps.now) && standing !== "elsewhere")
			found.push(
				foundOf(
					link,
					event,
					messagesAbout(posts, earlier, deps.lookup),
					{
						site,
						deps,
						standing,
					}
				)
			);
	}
	return { settled, found };
}
