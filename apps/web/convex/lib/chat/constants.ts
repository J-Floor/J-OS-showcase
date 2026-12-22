import {
	DAY_MS,
	DAYS_PER_WEEK,
	SIXTY_DAYS,
	THIRTY_DAYS,
} from "../constants.ts";

export const CHAT_PATHS = {
	suggestions: "/chat/suggestions",
	heartbeat: "/chat/heartbeat",
} as const;

export const BATCH_MAX = 200;
export const CITED_MAX = 40;
export const TEXT_MAX = 4000;
export const NAME_FIELD_MAX = 200;
/** A sender key: a hex HMAC-SHA-256. */
export const SENDER_KEY_MAX = 64;
export const SOURCE_KEY_MAX = 2000;
export const DECIDED_RETENTION_MS = THIRTY_DAYS;
export const PENDING_RETENTION_MS = SIXTY_DAYS;
export const HEARTBEAT_SILENCE_MS = 2 * DAY_MS;
export const CHAT_QUIET_MS = DAYS_PER_WEEK * DAY_MS;
export const PURGE_BATCH = 200;
const OPINION_TV_WEEKS = 4;
/** How long an approved opinion's slide shows on the TV. */
export const OPINION_TV_MS = OPINION_TV_WEEKS * DAYS_PER_WEEK * DAY_MS;
