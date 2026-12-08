import { normalizeText, requiredText } from "@j-os/result";
import { v, type Validator } from "convex/values";
import { err, ok, type Result } from "neverthrow";

import type { InputError } from "./errors/input.ts";

export { normalizeText, requiredText };

export const NAME_MAX = 200;
export const EMAIL_MAX = 254;
export const REFERRAL_MAX = 320;
export const VENTURE_NAME_MAX = 300;
export const TEXT_MAX = 5000;
export const DESCRIPTION_MAX = 1000;
/** Longest event link stored, measured after normalising (percent-encoding included); keeps the TV slide QR encodable. */
export const EVENT_LINK_MAX = 500;
export const PHONE_MAX = 50;
export const SSID_MAX = 64;
export const WIFI_PASSWORD_MAX = 128;

/** A patch ready for `db.patch`: null clears an optional field (undefined
 *  removes it); undefined leaves it untouched. */
export function withNullsCleared(
	patch: Record<string, unknown>
): Record<string, unknown> {
	return Object.fromEntries(
		Object.entries(patch).map(([key, value]) => [key, value ?? undefined])
	);
}

/** An error when a client-supplied string is longer than the field allows. */
export function checkLength(
	value: string | undefined,
	max: number
): Result<void, InputError> {
	return value !== undefined && value.length > max
		? err({ type: "FieldTooLong" })
		: ok();
}

/** An optional argument a patch can clear: a value sets it, null clears it,
 *  and leaving it out keeps it. */
export function clearable<
	Member extends Validator<unknown, "required", string>,
>(validator: Member) {
	return v.optional(v.union(validator, v.null()));
}

/** Optional free text: trimmed, capped at `max`, and undefined when blank. */
export function optionalCappedText(
	raw: string | undefined,
	max: number
): Result<string | undefined, InputError> {
	const text = normalizeText(raw) ?? undefined;
	return checkLength(text, max).map(() => text);
}

/** A batch's ids: at most `max`, each once. Checked before any write. */
export function checkBatch(
	ids: readonly string[],
	max: number
): Result<void, InputError> {
	if (ids.length > max) return err({ type: "BatchTooLarge" });
	return new Set(ids).size === ids.length
		? ok()
		: err({ type: "BatchDuplicateIds" });
}
