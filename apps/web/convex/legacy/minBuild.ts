import { UNTRACKED_ONLY } from "../lib/builds.ts";

/** The oldest build the backend still serves. `scripts/legacy/retire.ts`
 *  raises it when it deletes code older builds need. */
export const MIN_BUILD = UNTRACKED_ONLY;
