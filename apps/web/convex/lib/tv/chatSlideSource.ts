import { invariant } from "@j-os/result";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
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

// What an approved chat opinion puts in the pack: its slide while the opinion
// is approved and inside its four weeks, its page (the talk, the wordmark, the
// shared links, the invite QR) and its own copies of the fonts. The pack rules
// every owner shares (what fits, commit, remove) are in ownedSlide.ts; the
// page itself is `opinionSlideHtml` in lib/chat/opinionSlide.ts.

export type ChatSlideSource =
	| { kind: "waiting" }
	| { kind: "off" }
	| PlanOutcome;

/** What the slide shows: the opinion's title and its kept messages, as stored. */
export type ChatSlideContent = {
	title: string;
	messages: readonly DraftSource[];
};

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

/** The pack paths of a chat slide: its page, and one copy of each font under its own folder. */
export function chatSlidePaths(id: string): {
	html: string;
	fonts: Record<EventFontKey, string>;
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
	};
}

/** The slide id of a chat opinion, as the config and the tests name it. */
export function chatSlideIdOf(id: string): string {
	return `chat-${slugOf(id)}`;
}

/** The `<slide>` a chat opinion owns: always shown while it is on the TV, titled with the opinion's title as the slide prints it. */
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

/** The page and fonts for this content. The invite link is part of the page, so a changed link changes the page. */
function build(id: string, content: ChatSlideContent): Built {
	const paths = chatSlidePaths(id);
	const html = opinionSlideHtml({
		title: content.title,
		messages: content.messages,
		inviteUrl: whatsappInviteUrl(),
		fonts: EVENT_FONT_KEYS.map((key) => ({
			family: EVENT_FONTS[key].family,
			weights: EVENT_FONTS[key].weights,
			url: paths.fonts[key],
		})),
	});
	const files: FileSpec[] = EVENT_FONT_KEYS.map((key) => ({
		path: paths.fonts[key],
		contentType: packContentType(paths.fonts[key]),
		size: fontSize(key),
		origin: { font: key },
	}));
	return { html, files, isPictureDropped: false };
}

/** What the chat slide for this content should put in the pack now. */
export function planChatSlide(
	context: QueryCtx,
	id: Id<"chatSuggestions">,
	content: ChatSlideContent
): Promise<PlanOutcome> {
	return planOwned(context, {
		owner: { kind: "chat", id },
		slide: chatSlideEntry(id, content.title),
		builds: [build(id, content)],
	});
}

/** Whether the row is an approved opinion whose slide the board has seen, still inside its four weeks. An opinion approved before slides existed has no `tvUntil` and stays off. */
export function isOpinionOnTv(
	row: Doc<"chatSuggestions">,
	now: number
): boolean {
	return (
		row.status === "approved" &&
		row.payload.kind === "opinion" &&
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
	if (
		row === null ||
		!isOpinionOnTv(row, now) ||
		row.payload.kind !== "opinion"
	)
		return { kind: "off" };
	return planChatSlide(context, id, {
		title: row.payload.opinion.title,
		messages: row.citedMessages,
	});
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
