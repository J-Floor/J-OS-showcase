import { getOneFrom } from "convex-helpers/server/relationships";

import type { Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";

/** True when a pack file (`tvAssets` row) holds the blob. */
export async function assetHoldsBlob(
	context: QueryCtx,
	fileId: Id<"_storage">
): Promise<boolean> {
	const asset = await getOneFrom(
		context.db,
		"tvAssets",
		"by_fileId",
		fileId,
		"fileId"
	);
	return asset !== null;
}

/**
 * True when a slide, a pack file, the live pack zip, an event picture, a chat
 * suggestion's picture, or a signed agreement's PDF holds the blob. Deleting a
 * held blob would break that holder, so a discard leaves it be. `except` is a
 * suggestion whose hold does not count: the one handing the picture over.
 */
export async function isBlobHeld(
	context: QueryCtx,
	fileId: Id<"_storage">,
	except?: Id<"chatSuggestions">
): Promise<boolean> {
	if (await assetHoldsBlob(context, fileId)) return true;
	const config = await context.db.query("tvConfig").first();
	if (config?.packFileId === fileId) return true;
	// An index lookup: the legacy table can hold megabytes of HTML, and this runs once per row in loops.
	const legacy = await getOneFrom(
		context.db,
		"tvSlides",
		"by_fileId",
		fileId,
		"fileId"
	);
	if (legacy !== null) return true;
	// A signed agreement's PDF: deleting it would break the sealed record.
	const signature = await getOneFrom(
		context.db,
		"signatures",
		"by_fileId",
		fileId,
		"fileId"
	);
	if (signature !== null) return true;
	const boardSignature = await getOneFrom(
		context.db,
		"boardSignatures",
		"by_fileId",
		fileId,
		"fileId"
	);
	if (boardSignature !== null) return true;
	const event = await getOneFrom(
		context.db,
		"events",
		"by_picture",
		fileId,
		"pictureId"
	);
	if (event !== null) return true;
	const suggestions = await context.db
		.query("chatSuggestions")
		.withIndex("by_picture", (range) => range.eq("pictureId", fileId))
		.take(2);
	return suggestions.some((row) => row._id !== except);
}
