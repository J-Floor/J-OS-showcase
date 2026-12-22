import { guarded } from "@j-os/result";
import type { Result } from "neverthrow";

import { unexpected } from "../errors.ts";
import type { Found } from "../found.ts";
import { log } from "../log.ts";
import { describeModelError, type ModelError } from "../models/errors.ts";

/** What one stage found, and whether it ran to the end: a stage that failed leaves the batch unread for tomorrow. */
export type Stage = { found: Found[]; complete: boolean };

/** Runs one stage; a failure is logged by name and the stage finds nothing. */
export async function stage(
	name: string,
	run: () => Promise<Result<Found[], ModelError>>
): Promise<Stage> {
	const result = await guarded(run, unexpected);
	if (result.isErr()) {
		log(`${name} stage failed: ${describeModelError(result.error)}`);
		return { found: [], complete: false };
	}
	return { found: result.value, complete: true };
}
