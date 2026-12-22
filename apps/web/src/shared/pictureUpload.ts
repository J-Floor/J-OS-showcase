import type { ResultAsync } from "neverthrow";

import type { Id } from "../../convex/_generated/dataModel";
import { call, type ClientError } from "../lib/call.ts";

import { postFile, UPLOAD_FAILED } from "./postFile.ts";

/** Uploads a chosen picture: `uploadUrl` is the server's one-shot address, asked for by the caller.
 *  The file's type and size are checked by the caller first (`tvImageProblem`). */
export function uploadPictureFile(
	file: File,
	uploadUrl: Promise<string>
): ResultAsync<Id<"_storage">, ClientError> {
	return call(uploadUrl, UPLOAD_FAILED).andThen((target) =>
		postFile(target, file)
	);
}
