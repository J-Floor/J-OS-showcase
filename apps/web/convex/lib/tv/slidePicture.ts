import type { Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";

import type { FileSpec } from "./ownedSlide.ts";
import { imageExtension } from "./packPaths.ts";

// A picture a slide shows (an event's, a congrats'): the blob's type and size,
// read from storage, and the pack file it is copied into. Every slide source
// reads a picture this way, so the rules stay in one place.

export type SlidePicture = {
	pictureId: Id<"_storage">;
	extension: string;
	size: number;
	contentType: string;
};

/** The picture as the pack can take it: a stored image of a type the TV shows. Undefined when there is none or it is not one. */
export async function slidePictureOf(
	database: QueryCtx["db"],
	pictureId: Id<"_storage"> | undefined
): Promise<SlidePicture | undefined> {
	if (pictureId === undefined) return undefined;
	const meta = await database.system.get("_storage", pictureId);
	const contentType = meta?.contentType;
	const extension = imageExtension(contentType);
	if (meta === null || contentType === undefined || extension === undefined)
		return undefined;
	return { pictureId, extension, size: meta.size, contentType };
}

/** The pack file a picture is copied to, under the owner's folder. */
export function picturePathIn(folder: string, picture: SlidePicture): string {
	return `${folder}/picture-${picture.pictureId}.${picture.extension}`;
}

/** The pack file spec that copies the picture's blob into `path`. */
export function pictureFile(path: string, picture: SlidePicture): FileSpec {
	return {
		path,
		contentType: picture.contentType,
		size: picture.size,
		origin: { copyOf: picture.pictureId },
	};
}
