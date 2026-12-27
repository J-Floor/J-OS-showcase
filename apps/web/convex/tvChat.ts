// The slides chat opinions put on the TV (lib/tv/chatSlideSource.ts). Same
// runtime shape as tvEvents.ts: a query, mutations and an action in one file,
// so the default runtime's limits hold for each.
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalQuery } from "./_generated/server";
import { OPINION_TV_MS } from "./lib/chat/constants.ts";
import { internalMutation } from "./lib/functions.ts";
import type { JobResult } from "./lib/jobRun.ts";
import {
	type ChatSlideSource,
	chatSlideSource,
	commitChatSlideFiles,
	removeChatFromTv,
} from "./lib/tv/chatSlideSource.ts";
import { TV_LIMITS } from "./lib/tv/constants.ts";
import {
	type CommitOutcome,
	logOffTv,
	ownerIdsOnTv,
	removeNamedFromConfig,
} from "./lib/tv/ownedSlide.ts";
import { renderOwned } from "./lib/tv/renderOwned.ts";

/**
 * Puts the opinion on the TV or takes it off, from what it is now. Idempotent:
 * any number of runs converge. Nothing is written while the old TV list awaits
 * its migration; the daily reconcile tries again.
 */
export const syncChatSlide = internalMutation({
	args: { suggestionId: v.id("chatSuggestions") },
	handler: async (context, { suggestionId }): Promise<void> => {
		const source = await chatSlideSource(context, suggestionId, Date.now());
		if (source.kind === "waiting") return;
		if (source.kind === "off") {
			await removeChatFromTv(context, suggestionId);
			return;
		}
		if (source.kind === "full") {
			// A slide that cannot be refreshed must not keep showing old text.
			await removeChatFromTv(context, suggestionId);
			logOffTv({ kind: "chat", id: suggestionId }, source.reason);
			return;
		}
		await context.scheduler.runAfter(0, internal.tvChat.renderChatSlide, {
			suggestionId,
		});
	},
});

/** What `renderChatSlide` should store (an action has no database of its own). */
export const chatSlidePlan = internalQuery({
	args: { suggestionId: v.id("chatSuggestions") },
	handler: (context, { suggestionId }): Promise<ChatSlideSource> =>
		chatSlideSource(context, suggestionId, Date.now()),
});

const storedFile = v.object({
	path: v.string(),
	fileId: v.id("_storage"),
	size: v.number(),
	contentType: v.string(),
});

/** Takes a render into the pack, or says why not ("stale": a newer sync is on its way). */
export const commitChatSlide = internalMutation({
	args: {
		suggestionId: v.id("chatSuggestions"),
		html: v.string(),
		files: v.array(storedFile),
	},
	handler: (context, args): Promise<CommitOutcome> =>
		commitChatSlideFiles(context, args.suggestionId, args.html, args.files),
});

/** Renders the opinion's slide and commits what changed; an unchanged opinion writes nothing. */
export const renderChatSlide = internalAction({
	args: { suggestionId: v.id("chatSuggestions") },
	handler: async (context, { suggestionId }): Promise<void> => {
		const source = await context.runQuery(internal.tvChat.chatSlidePlan, {
			suggestionId,
		});
		// Full or off now: the sync takes the slide off rather than leave an old one.
		if (source.kind === "full" || source.kind === "off")
			await context.runMutation(internal.tvChat.syncChatSlide, {
				suggestionId,
			});
		if (source.kind !== "on") return;
		const rendered = await renderOwned(context, source, (html, files) =>
			context.runMutation(internal.tvChat.commitChatSlide, {
				suggestionId,
				html,
				files,
			})
		);
		if (rendered.isErr()) {
			// oxlint-disable-next-line eslint/no-console -- the operator reads a failed render in the Convex logs
			console.error(
				`tvChat: render of suggestion ${suggestionId} failed: ${String(rendered.error)}`
			);
			return;
		}
		// "stale": a newer sync is on its way. The daily reconcile repairs a render
		// that stays stale; no follow-up is scheduled here, so nothing can loop.
		if (rendered.value === "full")
			logOffTv(
				{ kind: "chat", id: suggestionId },
				"the pack filled up while the slide rendered"
			);
	},
});

/** Syncs are spread out so they do not all write the config at once. */
const RECONCILE_SPACING_MS = 1_000;
/** The newest approved opinions the reconcile looks at, bounded like the event one. */
const RECONCILE_OPINIONS_MAX = TV_LIMITS.maxSlides;

/**
 * Daily (crons.ts, after the event reconcile): syncs every chat slide the TV
 * knows of and every opinion approved in the last four weeks, so a slide that
 * was never added gets added and one past its four weeks leaves. An unchanged
 * opinion renders to the page it already has and writes nothing.
 */
export const reconcileChatSlides = internalMutation({
	args: {},
	handler: async (context): Promise<JobResult> => {
		const ids = await ownerIdsOnTv(context.db, "chat");
		if (ids === null) return {};
		const decided = await context.db
			.query("chatSuggestions")
			.withIndex("by_status_decidedAt", (range) =>
				range
					.eq("status", "approved")
					.gt("decidedAt", Date.now() - OPINION_TV_MS)
			)
			.order("desc")
			.take(RECONCILE_OPINIONS_MAX);
		for (const row of decided) ids.add(row._id);
		let delay = 0;
		for (const raw of ids) {
			const suggestionId: Id<"chatSuggestions"> | null =
				context.db.normalizeId("chatSuggestions", raw);
			if (suggestionId === null) {
				await removeNamedFromConfig(context, { kind: "chat", id: raw });
				continue;
			}
			await context.scheduler.runAfter(
				delay,
				internal.tvChat.syncChatSlide,
				{ suggestionId }
			);
			delay += RECONCILE_SPACING_MS;
		}
		return {};
	},
});
