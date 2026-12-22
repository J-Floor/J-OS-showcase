import { err, ok, type Result } from "neverthrow";

import { definedFields } from "../docPatch.ts";
import type { TvError } from "../errors/tv.ts";

import type { ConfigProblem, TvConfig, TvConfigSlide } from "./configXml.ts";
import { TV_LIMITS } from "./constants.ts";

/** A board edit's outcome: the next config, or why it is refused. */
export type ConfigEdit = Result<TvConfig, TvError>;

export type SlideFields = {
	title?: string;
	duration?: number;
	enabled?: boolean;
	src?: string;
};

/** An edit may name a field as `undefined`; that field is left as it was. */
type SlideEdit = {
	[Field in keyof SlideFields]?: SlideFields[Field] | undefined;
};

/** A slide an event owns. Only the event sync writes these. */
export type EventSlide = TvConfigSlide & { source: "event"; event: string };

/** A slide a chat suggestion owns. Only the suggestion's own sync writes these. */
export type ChatSlide = TvConfigSlide & { source: "chat"; suggestion: string };

/** A slide an owner writes: an event's or a chat suggestion's. */
export type OwnedSlide = EventSlide | ChatSlide;

/** Which owner a slide names: an event or a chat suggestion, by the id it was given. */
export type NamedOwner = { kind: "event" | "chat"; id: string };

/** An owner's slide owns these on its slide; the board may only set its `duration`. */
const OWNED_LOCKED_KEYS = ["title", "src", "enabled"] as const;

const NUMBERED = /^slide-(\d+)$/;

/** A slide an event owns (the event itself: the reconcile and the event sync). */
export function isEventSlide(slide: Pick<TvConfigSlide, "source">): boolean {
	return slide.source === "event";
}

/** A slide a chat suggestion owns. */
export function isChatSlide(slide: Pick<TvConfigSlide, "source">): boolean {
	return slide.source === "chat";
}

/** A slide an owner writes, whichever owner: the board may not edit or remove it by hand. */
export function isOwnedSlide(slide: Pick<TvConfigSlide, "source">): boolean {
	return isEventSlide(slide) || isChatSlide(slide);
}

/** Whether `slide` names `owner`. */
export function isOwnedBy(slide: TvConfigSlide, owner: NamedOwner): boolean {
	return owner.kind === "event"
		? slide.source === "event" && slide.event === owner.id
		: slide.source === "chat" && slide.suggestion === owner.id;
}

/** The owner an owned slide names. */
export function namedOwnerOf(slide: OwnedSlide): NamedOwner {
	return slide.source === "event"
		? { kind: "event", id: slide.event }
		: { kind: "chat", id: slide.suggestion };
}

/** The index of slide `id`, manual or owned. */
function slideIndex(config: TvConfig, id: string): Result<number, TvError> {
	const index = config.slides.findIndex((slide) => slide.id === id);
	return index === -1 ? err({ type: "TvSlideNotFound" }) : ok(index);
}

/** The index of the manual slide `id`; an owned slide is never removed by hand. */
function manualIndex(config: TvConfig, id: string): Result<number, TvError> {
	return slideIndex(config, id).andThen((index) =>
		isOwnedSlide(config.slides[index])
			? err({ type: "TvEventSlideLocked" as const })
			: ok(index)
	);
}

export function setSlideFields(
	config: TvConfig,
	id: string,
	fields: SlideEdit
): ConfigEdit {
	return slideIndex(config, id)
		.andThen((index) =>
			isOwnedSlide(config.slides[index]) &&
			OWNED_LOCKED_KEYS.some((key) => fields[key] !== undefined)
				? err({ type: "TvEventSlideLocked" } as const)
				: ok(index)
		)
		.map((index) => ({
			...config,
			slides: config.slides.map((slide, at) =>
				at === index ? { ...slide, ...definedFields(fields) } : slide
			),
		}));
}

/** Swaps with the neighbour (event slides included); a no-op at the ends. */
export function moveSlide(
	config: TvConfig,
	id: string,
	direction: "up" | "down"
): ConfigEdit {
	return slideIndex(config, id).map((index) => {
		const target = direction === "up" ? index - 1 : index + 1;
		if (target < 0 || target >= config.slides.length) return config;
		const slides = [...config.slides];
		slides.splice(target, 0, ...slides.splice(index, 1));
		return { ...config, slides };
	});
}

export function removeSlide(config: TvConfig, id: string): ConfigEdit {
	return manualIndex(config, id).map((index) => ({
		...config,
		slides: config.slides.filter((_, at) => at !== index),
	}));
}

export function appendSlide(
	config: TvConfig,
	slide: TvConfigSlide
): ConfigEdit {
	return isOwnedSlide(slide)
		? err({ type: "TvEventSlideLocked" })
		: appendChecked(config, slide);
}

/** Appends `slide` unless the TV is full or another slide has its id. */
function appendChecked(config: TvConfig, slide: TvConfigSlide): ConfigEdit {
	if (config.slides.length >= TV_LIMITS.maxSlides)
		return err({ type: "TvTooManySlides" });
	if (config.slides.some((other) => other.id === slide.id))
		return err({ type: "TvSlideInvalid" });
	return ok({ ...config, slides: [...config.slides, slide] });
}

/** `slide-<n>` one past the highest such id, so a removed number is never reused while a higher one exists. */
export function nextSlideId(config: TvConfig): string {
	const highest = config.slides.reduce((max, slide) => {
		const match = NUMBERED.exec(slide.id);
		return match ? Math.max(max, Number(match[1])) : max;
	}, 0);
	return `slide-${String(highest + 1)}`;
}

/** The slide its owner names, replaced where it is or appended. */
export function upsertOwnedSlide(
	config: TvConfig,
	slide: OwnedSlide
): ConfigEdit {
	const owner = namedOwnerOf(slide);
	const index = config.slides.findIndex((other) => isOwnedBy(other, owner));
	if (index !== -1) {
		// Another slide (a manual one) may not carry the id this event slide takes.
		if (
			config.slides.some(
				(other, at) => at !== index && other.id === slide.id
			)
		)
			return err({ type: "TvSlideInvalid" });
		return ok({
			...config,
			slides: config.slides.map((other, at) =>
				at === index ? { ...slide, duration: other.duration } : other
			),
		});
	}
	return appendChecked(config, slide);
}

/** The slides in the order of `ids`, which must name every current slide exactly once; the same order returns `config` itself (no write). */
export function reorderSlides(
	config: TvConfig,
	ids: readonly string[]
): ConfigEdit {
	const byId = new Map(config.slides.map((slide) => [slide.id, slide]));
	// A slide set that no longer matches the list the board saw: an event sync
	// added or removed a slide meanwhile.
	if (ids.length !== config.slides.length || new Set(ids).size !== ids.length)
		return err({ type: "TvConfigStale" });
	const slides: TvConfigSlide[] = [];
	for (const id of ids) {
		const slide = byId.get(id);
		if (!slide) return err({ type: "TvConfigStale" });
		slides.push(slide);
	}
	return slides.every((slide, at) => slide === config.slides[at])
		? ok(config)
		: ok({ ...config, slides });
}

/** The config without the slides `owner` names (its place and its delay are not the owner's to keep). */
export function removeOwnerSlides(
	config: TvConfig,
	owner: NamedOwner
): TvConfig {
	return {
		...config,
		slides: config.slides.filter((slide) => !isOwnedBy(slide, owner)),
	};
}

function ownedSlides(config: TvConfig): TvConfigSlide[] {
	return config.slides.filter((slide) => isOwnedSlide(slide));
}

/** What an owner owns on its slide: everything but its place and its `duration`, which the board sets (`OWNED_LOCKED_KEYS` lists the same locked fields: keep the two in step). */
function ownedKey(slide: TvConfigSlide): string {
	return JSON.stringify([
		slide.id,
		slide.type,
		slide.src,
		slide.enabled,
		slide.title,
		slide.source,
		slide.event,
		slide.suggestion,
	]);
}

/** Both are the same owned slide entry: every owner-set field equal (its place in the config and its delay do not count). */
export function sameOwnedSlide(
	left: TvConfigSlide,
	right: TvConfigSlide
): boolean {
	return ownedKey(left) === ownedKey(right);
}

/** A board save (the XML editor) keeps every owner-set field of an owned slide as it was (its place and its delay may change) and adds none. */
export function ownedSlideProblems(
	saved: TvConfig,
	next: TvConfig
): ConfigProblem[] {
	const before = ownedSlides(saved);
	const after = ownedSlides(next);
	return [
		...unmatched(before, after).map((slide) => ({
			message: isEventSlide(slide)
				? `Slide "${slide.id}" comes from an event: keep its title, file and shown setting as they were.`
				: `Slide "${slide.id}" is automatic: keep its title, file and shown setting as they were.`,
		})),
		...unmatched(after, before).map((slide) => ({
			message: isEventSlide(slide)
				? `Slide "${slide.id}" says it comes from an event: only events can add those.`
				: `Slide "${slide.id}" says it is automatic: only its owner can add those.`,
		})),
	];
}

/** The slides of `from` with no counterpart in `others`; counted, so a duplicated slide is seen. */
function unmatched(
	from: TvConfigSlide[],
	others: TvConfigSlide[]
): TvConfigSlide[] {
	const available = new Map<string, number>();
	for (const slide of others) {
		const key = ownedKey(slide);
		available.set(key, (available.get(key) ?? 0) + 1);
	}
	return from.filter((slide) => {
		const key = ownedKey(slide);
		const left = available.get(key) ?? 0;
		available.set(key, left - 1);
		return left <= 0;
	});
}

/** The one message for slides whose file is not among `paths` (the pack's files). */
export function missingFromPack(
	config: TvConfig,
	paths: ReadonlySet<string>
): string[] {
	return config.slides
		.filter((slide) => !paths.has(slide.src))
		.map(
			(slide) => `Slide "${slide.id}": ${slide.src} is not in the pack.`
		);
}

/** `missingFromPack` for the board editor, which can upload the file. */
export function missingSources(
	config: TvConfig,
	paths: ReadonlySet<string>
): ConfigProblem[] {
	return missingFromPack(config, paths).map((message) => ({
		message: `${message} Upload it first.`,
	}));
}

/** Said of an imported config that still carries owned slides (`readPackZip` drops them first). */
const PACK_OWNED_SLIDES_MESSAGE =
	"config.xml in a pack cannot hold automatic slides.";

/** What an owned slide is called in a message about its owner. */
function ownerLabel(slide: Pick<TvConfigSlide, "source">): string {
	return isEventSlide(slide) ? "an event slide" : "a chat slide";
}

/**
 * A pack import: the imported slides, with the owned slides already on the TV
 * kept as they are (delay included). Each goes back at the index it had before
 * the import, clamped to the new length, in ascending old index so they keep
 * their relative order. An import never carries its own.
 */
export function withOwnedSlides(
	imported: TvConfig,
	current: TvConfig
): Result<TvConfig, string[]> {
	if (imported.slides.some((slide) => isOwnedSlide(slide)))
		return err([PACK_OWNED_SLIDES_MESSAGE]);
	const owned = ownedSlides(current);
	const importedIds = new Set(imported.slides.map((slide) => slide.id));
	const clashes = owned
		.filter((slide) => importedIds.has(slide.id))
		.map(
			(slide) => `Slide id "${slide.id}" belongs to ${ownerLabel(slide)}.`
		);
	if (clashes.length > 0) return err(clashes);
	const slides = [...imported.slides];
	for (const event of owned) {
		const oldIndex = current.slides.findIndex(
			(slide) => slide.id === event.id
		);
		slides.splice(Math.min(oldIndex, slides.length), 0, event);
	}
	return slides.length > TV_LIMITS.maxSlides
		? err([
				`The TV can show at most ${String(TV_LIMITS.maxSlides)} slides, event slides included.`,
			])
		: ok({ ...imported, slides });
}
