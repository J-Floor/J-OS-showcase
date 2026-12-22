import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { ResultAsync } from "neverthrow";

import { PICTURE_MAX_BYTES, PICTURE_TYPES } from "../contract.ts";
import { pictureFileName, type PictureReference } from "../pictureFiles.ts";
import { readLimited } from "../readLimited.ts";
import type { MessageStore } from "../store.ts";

import { pictureOf, type RawMessage } from "./toStoredMessage.ts";

type PictureOutcome = "kept" | "skipped" | "failed";
type PictureTally = Record<PictureOutcome, number>;

type PictureDeps = {
	directory: string;
	/** The chunks of a picture's bytes, from WhatsApp's media CDN; no socket, so nothing is sent to the group. */
	download: (raw: RawMessage) => Promise<AsyncIterable<Uint8Array>>;
	store: Pick<MessageStore, "setPicture">;
};

/** The time one picture may take to download and save. */
const PICTURE_TIME_MAX_MS = 60_000;

function failed(): PictureOutcome {
	return "failed";
}

function isPictureType(value: string | null | undefined): boolean {
	return (PICTURE_TYPES as readonly string[]).includes(value ?? "");
}

/** Writes the file, mode 600, and records it on its message. */
async function save(
	deps: PictureDeps,
	id: string,
	bytes: Uint8Array,
	type: string
): Promise<void> {
	const file = pictureFileName(id);
	await mkdir(deps.directory, { recursive: true, mode: 0o700 });
	await writeFile(join(deps.directory, file), bytes, { mode: 0o600 });
	const picture: PictureReference = { file, type };
	deps.store.setPicture(id, picture);
}

/** The picture's bytes from WhatsApp's CDN, at most 8 MiB; null when they cannot be had. */
async function downloadOf(
	raw: RawMessage,
	deps: PictureDeps
): Promise<Uint8Array | null> {
	const stream = await ResultAsync.fromPromise(deps.download(raw), failed);
	if (stream.isErr()) return null;
	const bytes = await ResultAsync.fromPromise(
		readLimited(stream.value, PICTURE_MAX_BYTES),
		failed
	);
	return bytes.isOk() ? bytes.value : null;
}

/** Keeps the picture of one captioned image. Never throws: a failure is counted; a picture that is no longer wanted is not saved. */
export async function keepPicture(
	raw: RawMessage,
	deps: PictureDeps,
	isWanted: () => boolean = () => true
): Promise<PictureOutcome> {
	const id = raw.key.id;
	const image = pictureOf(raw);
	if (!id || !image || !isPictureType(image.mimetype)) return "skipped";
	const bytes = await downloadOf(raw, deps);
	if (bytes === null || !isWanted()) return "failed";
	const saved = await ResultAsync.fromPromise(
		save(deps, id, bytes, image.mimetype ?? ""),
		failed
	);
	return saved.isOk() ? "kept" : "failed";
}

/** One picture within its time limit: a slow one counts as failed, and its late bytes are not saved. */
async function keepWithinLimit(
	raw: RawMessage,
	deps: PictureDeps
): Promise<PictureOutcome> {
	let isLate = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const limit = new Promise<PictureOutcome>((resolve) => {
		timer = setTimeout(() => {
			isLate = true;
			resolve("failed");
		}, PICTURE_TIME_MAX_MS);
	});
	const outcome = await Promise.race([
		keepPicture(raw, deps, () => !isLate),
		limit,
	]);
	clearTimeout(timer);
	return outcome;
}

/** Keeps the pictures of the messages just stored, one after the other, and counts what happened to each. */
export async function keepPictures(
	raws: RawMessage[],
	deps: PictureDeps
): Promise<PictureTally> {
	const tally: PictureTally = { kept: 0, skipped: 0, failed: 0 };
	for (const raw of raws) {
		tally[await keepWithinLimit(raw, deps)] += 1;
	}
	return tally;
}
