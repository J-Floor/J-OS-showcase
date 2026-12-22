import { v } from "convex/values";

import { bySourceKey } from "./chatIngest.ts";
import type { PictureOutcome } from "./lib/chat/pictureHttp.ts";
import { allows } from "./lib/chat/suggestionState.ts";
import { internalMutation } from "./lib/functions.ts";
import { deleteBlob } from "./lib/tv/boardUpload.ts";
import { isTvImageType, TV_LIMITS } from "./lib/tv/constants.ts";

// The chat bot's pictures: one image for a pending event suggestion, stored by
// the picture route (lib/chat/pictureRoute.ts) and attached here by its key.

/** Keeps a stored picture on the pending event with this key, in place of its earlier one (the row's trigger drops that). Without such a row, or when the stored file is not an image the TV takes, the file is deleted. Never throws: a throw would undo the delete. */
export const attachPicture = internalMutation({
	args: { sourceKey: v.string(), fileId: v.id("_storage") },
	handler: async (
		context,
		{ sourceKey, fileId }
	): Promise<PictureOutcome> => {
		const meta = await context.db.system.get("_storage", fileId);
		const isImage =
			meta !== null &&
			isTvImageType(meta.contentType) &&
			meta.size <= TV_LIMITS.imageMaxBytes;
		if (!isImage) {
			await deleteBlob(context, fileId);
			return "invalid";
		}
		const row = await bySourceKey(context, sourceKey);
		if (
			row?.kind !== "event" ||
			!allows(row, { type: "update" }, Date.now())
		) {
			await deleteBlob(context, fileId);
			return "unwanted";
		}
		await context.db.patch(row._id, { pictureId: fileId });
		return "attached";
	},
});
