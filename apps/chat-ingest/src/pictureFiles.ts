import { createHash } from "node:crypto";
import { existsSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";

/** Where a kept picture is: its file name in the picture folder, and its content type. */
export type PictureReference = { file: string; type: string };

/** The file name of a message's picture: a hash of the message id, so no id shows in a file name. */
export function pictureFileName(messageId: string): string {
	return createHash("sha256").update(messageId).digest("hex");
}

/** Deletes every file that no kept message's picture is named for, including leftovers of a crash. Returns how many. */
export function purgePictures(directory: string, keptIds: string[]): number {
	if (!existsSync(directory)) return 0;
	const keep = new Set(keptIds.map((id) => pictureFileName(id)));
	const entries = readdirSync(directory, { withFileTypes: true });
	let removed = 0;
	for (const entry of entries) {
		if (!entry.isFile() || keep.has(entry.name)) continue;
		unlinkSync(join(directory, entry.name));
		removed += 1;
	}
	return removed;
}
