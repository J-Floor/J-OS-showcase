import { invariant } from "@j-os/result";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { congratsSlideHtml } from "../chat/congratsSlide.ts";
import type { DraftSource } from "../chat/opinionDraft.ts";
import { opinionSlideHtml, slideTitle } from "../chat/opinionSlide.ts";
import { refuse } from "../result.ts";
import { whatsappInviteUrl } from "../whatsappInvite.ts";

import type { ChatSlide } from "./configEdits.ts";
import { isAwaitingMigration, readConfig } from "./configStore.ts";
import { EVENT_FONTS } from "./eventFonts.ts";
import {
	EVENT_FONT_KEYS,
	type EventFontKey,
	fontSize,
} from "./eventSlideFiles.ts";
import {
	type Built,
	type CommitOutcome,
	commitOwned,
	type FileSpec,
	type PlanOutcome,
	planOwned,
	removeOwned,
	type StoredFile,
} from "./ownedSlide.ts";
import { packContentType } from "./packPaths.ts";
import {
	picturePathIn,
	pictureFile,
	type SlidePicture,
	slidePictureOf,
} from "./slidePicture.ts";

// What an approved chat suggestion puts in the pack: an opinion's slide while
// it is approved and inside its four weeks, or a congrats' slide inside its
// two weeks. Each has its page and its own copies of the fonts; a congrats also
// copies its picture. The pack rules every owner shares (what fits, commit,
// remove) are in ownedSlide.ts; the pages are `opinionSlideHtml` in
// lib/chat/opinionSlide.ts and `congratsSlideHtml` in lib/chat/congratsSlide.ts.

export type ChatSlideSource =
	| { kind: "waiting" }
	| { kind: "off" }
	| PlanOutcome;

/** What an opinion's slide shows: its title and its kept messages, as stored. */
export type OpinionSlideContent = {
	kind: "opinion";
	title: string;
	messages: readonly DraftSource[];
};

/** What a congrats' slide shows, as stored: the text, the link its QR holds, and the picture the row holds. */
export type CongratsSlideContent = {
	kind: "congrats";
	founderName: string;
	quote: string;
	ask?: string | undefined;
	link?: string | undefined;
	pictureId?: Id<"_storage"> | undefined;
};

export type ChatSlideContent = OpinionSlideContent | CongratsSlideContent;

export const TV_CHAT_SLIDE_SECONDS = 20;
/** Lowercase letters and digits: the paths go into `url("...")` in the page's `<style>`. */
const ID_PATTERN = /^[a-z0-9]+$/;

/** The id as a pack name. Production ids are already lowercase; the test backend's carry the table name, which has capitals, and a slide path must be lowercase. */
function slugOf(id: string): string {
	// oxlint-disable-next-line eslint/no-restricted-properties -- an id is not UI text: lowercasing it makes a pack name
	const slug = id.toLowerCase();
	invariant(
		ID_PATTERN.test(slug),
		"slugOf: the suggestion id is not [a-z0-9]+"
	);
	return slug;
}

/** The pack paths of a chat slide: its page, one copy of each font under its own folder, and its picture's copy when it has one. */
export function chatSlidePaths(
	id: string,
	picture?: SlidePicture
): {
	html: string;
	fonts: Record<EventFontKey, string>;
	picture?: string;
} {
	const folder = `assets/chat/${slugOf(id)}`;
	return {
		html: `slides/chat-${slugOf(id)}.html`,
		fonts: Object.fromEntries(
			EVENT_FONT_KEYS.map((key) => [
				key,
				`${folder}/${EVENT_FONTS[key].file}`,
			])
		) as Record<EventFontKey, string>,
		...(picture === undefined
			? {}
			: { picture: picturePathIn(folder, picture) }),
	};
}

/** The slide id of a chat opinion, as the config and the tests name it. */
export function chatSlideIdOf(id: string): string {
	return `chat-${slugOf(id)}`;
}

/** The `<slide>` a chat suggestion owns: always shown while it is on the TV, titled as the slide prints it (the opinion's title, the founder's name). */
export function chatSlideEntry(id: string, title: string): ChatSlide {
	return {
		id: chatSlideIdOf(id),
		type: "html",
		src: chatSlidePaths(id).html,
		duration: TV_CHAT_SLIDE_SECONDS,
		enabled: true,
		title: slideTitle(title),
		source: "chat",
		suggestion: id,
	};
}

/** The fonts a chat page uses: one pack file each, and the faces its `@font-face` rules name. */
function fontsOf(paths: ReturnType<typeof chatSlidePaths>) {
	const files: FileSpec[] = EVENT_FONT_KEYS.map((key) => ({
		path: paths.fonts[key],
		contentType: packContentType(paths.fonts[key]),
		size: fontSize(key),
		origin: { font: key },
	}));
	const faces = EVENT_FONT_KEYS.map((key) => ({
		family: EVENT_FONTS[key].family,
		weights: EVENT_FONTS[key].weights,
		url: paths.fonts[key],
	}));
	return { files, faces };
}

/** An opinion's page and fonts. The invite link is part of the page, so a changed link changes the page. */
function opinionBuild(id: string, content: OpinionSlideContent): Built {
	const paths = chatSlidePaths(id);
	const fonts = fontsOf(paths);
	const html = opinionSlideHtml({
		title: content.title,
		messages: content.messages,
		inviteUrl: whatsappInviteUrl(),
		fonts: fonts.faces,
	});
	return { html, files: fonts.files, isPictureDropped: false };
}

/** A congrats' page, fonts and picture. The QR and the picture are part of the page. */
function congratsBuild(
	id: string,
	content: CongratsSlideContent,
	picture: SlidePicture | undefined
): Built {
	const paths = chatSlidePaths(id, picture);
	const fonts = fontsOf(paths);
	const html = congratsSlideHtml({
		founderName: content.founderName,
		quote: content.quote,
		ask: content.ask,
		link: content.link,
		picture: paths.picture,
		fonts: fonts.faces,
	});
	const files = fonts.files;
	if (picture === undefined || paths.picture === undefined)
		return { html, files, isPictureDropped: false };
	return {
		html,
		files: [...files, pictureFile(paths.picture, picture)],
		isPictureDropped: false,
	};
}

/** The builds to try for a congrats, best first: with its picture, then without it. */
function congratsBuilds(
	id: string,
	content: CongratsSlideContent,
	picture: SlidePicture | undefined
): Built[] {
	const full = congratsBuild(id, content, picture);
	if (picture === undefined) return [full];
	return [
		full,
		{ ...congratsBuild(id, content, undefined), isPictureDropped: true },
	];
}

/** What the chat slide for this content should put in the pack now. */
export async function planChatSlide(
	context: QueryCtx,
	id: Id<"chatSuggestions">,
	content: ChatSlideContent
): Promise<PlanOutcome> {
	if (content.kind === "opinion")
		return planOwned(context, {
			owner: { kind: "chat", id },
			slide: chatSlideEntry(id, content.title),
			builds: [opinionBuild(id, content)],
		});
	const picture = await slidePictureOf(context.db, content.pictureId);
	return planOwned(context, {
		owner: { kind: "chat", id },
		slide: chatSlideEntry(id, content.founderName),
		builds: congratsBuilds(id, content, picture),
	});
}

/** Whether the row is an approved suggestion whose slide the board has seen, still inside its window. A row approved before slides existed has no `tvUntil` and stays off. */
function isOnTv(row: Doc<"chatSuggestions">, now: number): boolean {
	return (
		row.status === "approved" &&
		row.tvUntil !== undefined &&
		now < row.tvUntil
	);
}

/** What the chat slide should put in the pack now, from the stored row. */
export async function chatSlideSource(
	context: QueryCtx,
	id: Id<"chatSuggestions">,
	now: number
): Promise<ChatSlideSource> {
	const { isSaved } = await readConfig(context.db);
	if (await isAwaitingMigration(context.db, isSaved))
		return { kind: "waiting" };
	const row = await context.db.get(id);
	if (row === null || !isOnTv(row, now)) return { kind: "off" };
	if (row.payload.kind === "opinion")
		return planChatSlide(context, id, {
			kind: "opinion",
			title: row.payload.opinion.title,
			messages: row.citedMessages,
		});
	if (row.payload.kind === "congrats")
		return planChatSlide(context, id, {
			kind: "congrats",
			founderName: row.payload.congrats.founderName,
			quote: row.payload.congrats.quote,
			ask: row.payload.congrats.ask,
			link: row.payload.congrats.link,
			pictureId: row.pictureId,
		});
	return { kind: "off" };
}

/** Refuses with `SuggestionTvFull` when the slide cannot go on the TV now. A TV still awaiting its migration cannot tell, so the approval goes through and the sync decides later. */
export async function refuseIfTvFull(
	context: QueryCtx,
	id: Id<"chatSuggestions">,
	content: ChatSlideContent
): Promise<void> {
	const { isSaved } = await readConfig(context.db);
	if (await isAwaitingMigration(context.db, isSaved)) return;
	const plan = await planChatSlide(context, id, content);
	if (plan.kind === "full") refuse({ type: "SuggestionTvFull" });
}

/** Takes a render's stored files into the pack, when the page is still the one the live row renders to and every file is in place. */
export async function commitChatSlideFiles(
	context: MutationCtx,
	id: Id<"chatSuggestions">,
	html: string,
	stored: StoredFile[]
): Promise<CommitOutcome> {
	const source = await chatSlideSource(context, id, Date.now());
	if (source.kind === "full") {
		await removeOwned(context, { kind: "chat", id });
		return "full";
	}
	if (source.kind !== "on") return "stale";
	return commitOwned(context, source, html, stored);
}

/** Takes the opinion's slide and its files off the TV, in the caller's transaction. */
export function removeChatFromTv(
	context: MutationCtx,
	id: Id<"chatSuggestions">
): Promise<void> {
	return removeOwned(context, { kind: "chat", id });
}
