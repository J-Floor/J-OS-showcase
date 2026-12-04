import { v } from "convex/values";

import { boardChatIngestAlert } from "../../emails/generated/boardChatIngestAlert.ts";
import {
	chatUrl,
	emailUrls,
	manageNotificationsUrl,
} from "../../emails/urls.ts";
import { boardIds } from "../audience.ts";
import { defineKind } from "../types.ts";

/**
 * The chat bot was logged out, stopped reporting, lost the chat or heard
 * nothing for a week, or is fine again (`resolved`). Whether to send is decided by `opsAlerts.claim` at the caller. Push
 * and email. `tag` is the opsAlerts key, so a newer alert replaces the older
 * one.
 */
export const chatIngestAlert = defineKind({
	category: "chat",
	delivery: "urgent",
	payload: v.object({
		title: v.string(),
		body: v.string(),
		tag: v.string(),
		resolved: v.boolean(),
	}),
	audience: (context) => boardIds(context),
	push: ({ title, body, tag }) => ({ title, body, url: chatUrl(), tag }),
	email: ({ title, body, resolved }) => {
		const { html, text } = boardChatIngestAlert({
			headline: title,
			detail: body,
			chatUrl: chatUrl(),
			manageUrl: manageNotificationsUrl(),
			logoUrl: emailUrls().logoUrl,
		});
		return {
			subject: resolved
				? "J floor chat bot is back online"
				: "J floor chat bot needs attention",
			html,
			text,
		};
	},
});
