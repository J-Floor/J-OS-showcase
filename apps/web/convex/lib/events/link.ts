import { err, ok, type Result } from "neverthrow";

import type { InputError } from "../errors/input.ts";
import { normalizeHttpUrl } from "../safeUrl.ts";
import { EVENT_LINK_MAX, normalizeText } from "../validate.ts";

/** Raw input beyond this is refused before normalising (percent-encoding can grow a link about sixfold). */
const RAW_LINK_MAX = 4000;

/** The event link as stored: http(s) only, scheme defaulted, capped after normalising; blank clears it (ok of undefined). Used by the board's edits and by a new event's birth. */
export function eventLink(
	link: string
): Result<string | undefined, InputError> {
	if (normalizeText(link) === null) return ok(undefined);
	// Cheap guard before normalising: absurd input is never worth the work.
	if (link.length > RAW_LINK_MAX) return err({ type: "LinkTooLong" });
	const normalized = normalizeHttpUrl(link);
	if (normalized === null) return err({ type: "LinkNotHttp" });
	// The cap is on the stored (percent-encoded) value, which the QR must fit.
	if (normalized.length > EVENT_LINK_MAX) return err({ type: "LinkTooLong" });
	return ok(normalized);
}
