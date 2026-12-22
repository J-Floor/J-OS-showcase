import { type Result, ResultAsync } from "neverthrow";

import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { ActionCtx } from "../../_generated/server";

import { fontBytes } from "./eventSlideFiles.ts";
import {
	type CommitOutcome,
	type OnSource,
	type StoredFile,
	sizesByPath,
	wantedPaths,
} from "./ownedSlide.ts";
import { HTML_CONTENT_TYPE } from "./packPaths.ts";

// The render half of an owner's slide: store what changed (a page, a file the
// owner does not hold yet at its size), commit it, and discard what no commit
// took. An action has no database of its own, so the commit is a mutation the
// owner passes in.

async function storeFile(
	context: ActionCtx,
	path: string,
	blob: Blob,
	contentType: string
): Promise<StoredFile> {
	const fileId = await context.storage.store(
		new Blob([blob], { type: contentType })
	);
	return { path, fileId, size: blob.size, contentType };
}

async function currentPage(
	context: ActionCtx,
	source: OnSource
): Promise<string | undefined> {
	const row = source.owned.find(
		(file) => file.path === source.slide.src && !file.isGone
	);
	if (row === undefined) return undefined;
	const blob = await context.storage.get(row.fileId);
	return blob === null ? undefined : blob.text();
}

/** Stores the page when its text changed, and each file the owner does not hold yet at its size. */
async function storeChanged(
	context: ActionCtx,
	source: OnSource,
	stored: StoredFile[]
): Promise<void> {
	if ((await currentPage(context, source)) !== source.html)
		stored.push(
			await storeFile(
				context,
				source.slide.src,
				new Blob([source.html]),
				HTML_CONTENT_TYPE
			)
		);
	const owned = sizesByPath(source.owned.filter((file) => !file.isGone));
	for (const file of source.files) {
		if (owned.get(file.path) === file.size) continue;
		const blob =
			"font" in file.origin
				? new Blob([fontBytes(file.origin.font).slice().buffer])
				: await context.storage.get(file.origin.copyOf);
		// A picture deleted since the plan: the commit sees a changed slide and refuses.
		if (blob !== null)
			stored.push(
				await storeFile(context, file.path, blob, file.contentType)
			);
	}
}

function needsCommit(source: OnSource, stored: StoredFile[]): boolean {
	const wanted = wantedPaths(source.slide.src, source.files);
	return (
		stored.length > 0 ||
		!source.isListed ||
		source.owned.some((file) => !wanted.has(file.path))
	);
}

/**
 * Discards the blobs a render stored without a commit taking them, through
 * `discard` (an atomic delete-unless-held). A thrown commit is not a failed
 * commit: its response may be what was lost, so only a blob nothing holds is
 * deleted. A failing discard keeps them (an orphan beats a broken slide) and
 * never throws, so it cannot hide the error that sent us here.
 */
export async function discardStored(
	discard: (fileIds: Id<"_storage">[]) => Promise<unknown>,
	stored: StoredFile[]
): Promise<void> {
	if (stored.length === 0) return;
	// A failing discard keeps the blobs on purpose.
	await ResultAsync.fromThrowable(
		async () => discard(stored.map((file) => file.fileId)),
		() => "DiscardFailed"
	)().unwrapOr(undefined);
}

/**
 * Renders what changed for `source` and commits it through `commit`. Returns
 * "unchanged" when the owner already holds exactly this slide (nothing is
 * written), else the commit's outcome. Blobs a commit did not take are
 * discarded, whatever went wrong; a failure comes back as an error value.
 */
export async function renderOwned(
	context: ActionCtx,
	source: OnSource,
	commit: (html: string, files: StoredFile[]) => Promise<CommitOutcome>
): Promise<Result<CommitOutcome | "unchanged", unknown>> {
	const stored: StoredFile[] = [];
	const progress: { outcome?: CommitOutcome } = {};
	const rendered = await ResultAsync.fromThrowable(
		async () => {
			await storeChanged(context, source, stored);
			if (!needsCommit(source, stored)) return "unchanged" as const;
			progress.outcome = await commit(source.html, stored);
			return progress.outcome;
		},
		(error) => error
	)();
	// A stored file the commit did not take belongs to no one, unless the
	// commit landed and only its reply was lost (outcome unknown): a holder
	// keeps its blob.
	if (progress.outcome !== "committed")
		await discardStored(
			(fileIds) =>
				context.runMutation(internal.tvPackInternal.discardBlobs, {
					fileIds,
				}),
			stored
		);
	return rendered;
}
