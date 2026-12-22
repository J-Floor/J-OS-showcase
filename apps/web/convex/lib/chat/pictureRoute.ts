import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { ActionCtx } from "../../_generated/server";
import { rateLimiter } from "../rateLimit.ts";

import type { PicturePostDeps } from "./pictureHttp.ts";

/** The picture route's dependencies, bound to one request's action context: the shared secret, the chat rate limit, storage and the attach mutation. */
export function pictureRouteDeps(
	context: ActionCtx,
	secret: string | undefined
): PicturePostDeps<Id<"_storage">> {
	return {
		secret,
		limit: () =>
			rateLimiter.limit(context, "chatPictures").then(({ ok }) => ok),
		store: (bytes, contentType) =>
			context.storage.store(new Blob([bytes], { type: contentType })),
		attach: (sourceKey, fileId) =>
			context.runMutation(internal.chatPictures.attachPicture, {
				sourceKey,
				fileId,
			}),
		discard: (fileId) => context.storage.delete(fileId),
	};
}
