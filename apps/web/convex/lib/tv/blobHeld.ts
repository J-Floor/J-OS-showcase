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
 * True when a slide, a pack file, the live pack zip, an event picture, or a
 * signed agreement's PDF holds the blob. Deleting a held blob would break that
 * holder, so a discard leaves it be.
 */
export async function isBlobHeld(
	context: QueryCtx,
	fileId: Id<"_storage">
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
	return event !== null;
}
