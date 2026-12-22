import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { refuse } from "../result.ts";

import { isBlobHeld } from "./blobHeld.ts";
import { isTvImageType, TV_LIMITS } from "./constants.ts";

/**
 * Validates only. A throw rolls the whole mutation back, so deleting a
 * rejected blob here would be undone; the client calls a discard mutation.
 */
export async function checkImage(
	context: MutationCtx,
	fileId: Id<"_storage">
): Promise<void> {
	const meta = await context.db.system.get("_storage", fileId);
	const isValid =
		meta !== null &&
		isTvImageType(meta.contentType) &&
		meta.size <= TV_LIMITS.imageMaxBytes;
	if (!isValid) refuse({ type: "TvImageInvalid" });
}

/**
 * Validates a picture a new holder is about to take (an event's, a chat
 * suggestion's): a real image that nothing else holds. `heldBy` is the one
 * suggestion that may already hold it, the row that hands its picture over.
 */
export async function checkNewPicture(
	context: MutationCtx,
	fileId: Id<"_storage">,
	heldBy?: Id<"chatSuggestions">
): Promise<void> {
	await checkImage(context, fileId);
	if (await isBlobHeld(context, fileId, heldBy))
		refuse({ type: "TvImageInvalid" });
}
