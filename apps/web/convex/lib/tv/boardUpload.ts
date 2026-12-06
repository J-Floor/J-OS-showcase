import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";

import { isBlobHeld } from "./blobHeld.ts";

/** Deletes a blob unless it has already vanished (a delete of a missing one throws). */
export async function deleteBlob(
	context: MutationCtx,
	fileId: Id<"_storage">
): Promise<void> {
	if (await context.db.system.get("_storage", fileId))
		await context.storage.delete(fileId);
}

/** Deletes a blob unless a slide, a pack file, the live pack, a legacy slide or an event holds it. */
export async function deleteIfUnheld(
	context: MutationCtx,
	fileId: Id<"_storage">
): Promise<void> {
	if (!(await isBlobHeld(context, fileId))) await deleteBlob(context, fileId);
}

/** A one-shot URL to upload a picture to. Callers gate it with a board-level builder. */
export async function boardUploadUrl(context: MutationCtx): Promise<string> {
	return context.storage.generateUploadUrl();
}

/** Drops an upload unless a slide or an event holds it. Callers gate it with a board-level builder. */
export async function discardUnheldUpload(
	context: MutationCtx,
	fileId: Id<"_storage">
): Promise<void> {
	await deleteIfUnheld(context, fileId);
}
