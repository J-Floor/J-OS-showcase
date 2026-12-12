import type { Infer } from "convex/values";

import {
	activityDetails,
	doorLogOutcome,
	editValue,
	lockSlot,
} from "../../schema.ts";

// Defined in schema.ts (import cycle otherwise); re-exported for log callers.
export { activityDetails, doorLogOutcome, editValue, lockSlot };
export type ActivityDetails = Infer<typeof activityDetails>;
