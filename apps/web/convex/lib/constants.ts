// apps/web/convex/lib/constants.ts
/**
 * Backend lifecycle constants (Convex runtime). Frontend-only constants such as
 * the WhatsApp invite URL live under `src/` — Convex cannot import across the
 * runtime boundary, so the two have separate homes by design.
 */

export const DAY_MS = 86_400_000;

export const DAYS_PER_WEEK = 7;

export const THIRTY_DAYS = 2_592_000_000;

export const SIXTY_DAYS = 5_184_000_000;

export const NINETY_DAYS = 7_776_000_000;

export const SIXTY_TWO_DAYS = 5_356_800_000;

export const HEX_RADIX = 16;

/** A denied applicant may re-apply only after this window elapses (6 months). */
export const REAPPLY_DEBOUNCE_MS = 15_552_000_000;

/** How long an applicant has to click the email-confirmation link (7 days). */
export const VERIFY_TTL_MS = 604_800_000;

export const DOOR_LOG_PAGE_SIZE = 100;

/** Rows per older page of the activity log. */
export const LOG_PAGE_SIZE = 100;

/** Most head rows the live activity log reads in one query; a head that reaches it re-reads its floor. */
export const LOG_HEAD_MAX = 500;

export const NOTIFICATIONS_PAGE_SIZE = 50;

export const UNREAD_COUNT_CAP = 99;

export const TASK_BATCH_MAX = 100;

export const TRIAGE_BATCH_MAX = 50;

export const APPROVAL_BATCH_MAX = 50;
