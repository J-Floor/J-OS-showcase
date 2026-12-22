import type { Chat, Picture } from "../chat.ts";
import type { Found } from "../found.ts";
import { fetchPicture } from "../sites/web.ts";

/** The picture posted in the chat: that of the newest cited message that has one. */
export async function pictureInChat(
	found: Found,
	chat: Chat
): Promise<Picture | null> {
	const newest = chat
		.byIds(found.suggestion.citedMessages.map((cited) => cited.messageId))
		.filter((message) => message.picture !== undefined)
		.sort((left, right) => right.sentAt - left.sentAt)[0];
	return newest ? chat.pictureOf(newest) : null;
}

/** The cover of a Luma-like event page, read from the site's picture hosts; null when there is no cover that can be read. */
export async function coverOf(
	found: Found,
	fetcher: typeof fetch = fetch
): Promise<Picture | null> {
	if (found.cover === undefined) return null;
	const image = await fetchPicture(
		found.cover.url,
		found.cover.hosts,
		fetcher
	);
	return image.isOk() ? image.value : null;
}
