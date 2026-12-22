import { Result, ResultAsync } from "neverthrow";

import { isTvImageType, TV_LIMITS } from "../tv/constants.ts";

import { SOURCE_KEY_MAX } from "./constants.ts";
import { chatGate, type ChatGateDeps } from "./http.ts";

// The chat bot's picture route: one image for a pending event suggestion. The
// gate (secret, bearer, rate limit) is the one every chat route shares. The
// bytes are stored and attached in the caller's deps; this file only shapes
// the request and the answer. It never echoes the key or the bytes.

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_TOO_LARGE = 413;
const HTTP_SERVER_ERROR = 500;

/** What the attach step did with the stored file: kept on a pending event, dropped
 *  because nothing wants it, or refused because its stored type is not an image. */
export type PictureOutcome = "attached" | "unwanted" | "invalid";

/** The body's bytes, backed by an ArrayBuffer so a Blob takes them. */
export type PictureBytes = Uint8Array<ArrayBuffer>;

export type PicturePostDeps<FileId> = ChatGateDeps & {
	/** The body cap in bytes; the TV's image cap unless a test lowers it. */
	maxBytes?: number;
	store: (bytes: PictureBytes, contentType: string) => Promise<FileId>;
	attach: (sourceKey: string, fileId: FileId) => Promise<PictureOutcome>;
	/** Deletes a stored file the attach step did not keep (it threw). */
	discard: (fileId: FileId) => Promise<void>;
};

function status(code: number): Response {
	return new Response(null, { status: code });
}

/** The source key from its header: percent-encoded, non-empty, within the cap. Null when it does not fit. */
function sourceKeyOf(header: string | null): string | null {
	if (header === null || header === "") return null;
	const key = Result.fromThrowable(decodeURIComponent)(header);
	if (key.isErr()) return null;
	return key.value !== "" && key.value.length <= SOURCE_KEY_MAX
		? key.value
		: null;
}

/** The body's bytes, or null once it passes `max`: the stream stops there, so a
 *  body with no or a false length is never read whole. */
async function readBounded(
	request: Request,
	max: number
): Promise<PictureBytes | null> {
	const reader = request.body?.getReader();
	if (!reader) return new Uint8Array(new ArrayBuffer(0));
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > max) {
			await reader.cancel();
			return null;
		}
		chunks.push(value);
	}
	const bytes = new Uint8Array(new ArrayBuffer(total));
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return bytes;
}

/** The image type from its header, parameters dropped; null when the TV does not take it. */
function imageTypeOf(header: string | null): string | null {
	const type = (header ?? "").split(";")[0]?.trim() ?? "";
	return isTvImageType(type) ? type : null;
}

/** The request's image type, key and body, or the answer that refuses it. */
async function pictureShape(
	request: Request,
	max: number
): Promise<
	{ contentType: string; sourceKey: string; bytes: PictureBytes } | Response
> {
	const contentType = imageTypeOf(request.headers.get("content-type"));
	if (contentType === null) return status(HTTP_BAD_REQUEST);
	const sourceKey = sourceKeyOf(request.headers.get("x-source-key"));
	if (sourceKey === null) return status(HTTP_BAD_REQUEST);
	const declared = request.headers.get("content-length");
	if (declared !== null && Number(declared) > max)
		return status(HTTP_TOO_LARGE);
	const bytes = await readBounded(request, max);
	if (bytes === null) return status(HTTP_TOO_LARGE);
	if (bytes.byteLength === 0) return status(HTTP_BAD_REQUEST);
	return { contentType, sourceKey, bytes };
}

/** A picture POST: the gate, the shape, then store and attach. 200 whether or not the suggestion still wants it. */
export async function handlePicturePost<FileId>(
	request: Request,
	deps: PicturePostDeps<FileId>
): Promise<Response> {
	const refused = await chatGate(request, deps);
	if (refused) return refused;
	const shape = await pictureShape(
		request,
		deps.maxBytes ?? TV_LIMITS.imageMaxBytes
	);
	if (shape instanceof Response) return shape;
	const { contentType, sourceKey, bytes } = shape;
	const fileId = await deps.store(bytes, contentType);
	const attached = await ResultAsync.fromThrowable(
		deps.attach,
		() => "AttachFailed"
	)(sourceKey, fileId);
	if (attached.isErr()) {
		// A fixed line only: the error may quote the key. The stored file goes, so none is left behind.
		await deps.discard(fileId);
		// oxlint-disable-next-line eslint/no-console -- the operator reads a failed picture in the Convex logs
		console.error("[chat-ingest] picture attach failed");
		return status(HTTP_SERVER_ERROR);
	}
	return status(attached.value === "invalid" ? HTTP_BAD_REQUEST : HTTP_OK);
}
