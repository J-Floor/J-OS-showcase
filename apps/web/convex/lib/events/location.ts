import { ADDRESS } from "@j-os/address";
import { ok, type Result } from "neverthrow";

import type { InputError } from "../errors/input.ts";
import { checkLength, NAME_MAX } from "../validate.ts";

const J_FLOOR_NAME = /^j[\s-]*floor$/i;
const STREET_SUFFIX = /(strasse|straße|str\.|str)(?=\s|$)/gi;

/** Normalizes a street address for J-floor comparison (case, whitespace, strasse/straße/str./str). */
function normalizeStreet(text: string): string {
	return (
		text
			.trim()
			// oxlint-disable-next-line eslint/no-restricted-properties -- address comparison key, not UI text
			.toLowerCase()
			.replaceAll(STREET_SUFFIX, "str")
			.replaceAll(/\s+/g, " ")
	);
}

const SPACE_STREET = normalizeStreet(ADDRESS.street);

/** Whether a trimmed location names J floor itself (blank/J floor/space street address). */
function isSpaceLocation(trimmed: string): boolean {
	if (J_FLOOR_NAME.test(trimmed)) return true;
	const street = normalizeStreet(trimmed);
	return street === SPACE_STREET || street.startsWith(`${SPACE_STREET},`);
}

/**
 * Normalizes an optional event location: blank, null, or J floor itself
 * normalizes to `undefined` (meaning the space). Any other non-empty string
 * is trimmed and returned as an off-site/partner venue.
 */
export function normalizeLocation(
	value: string | null | undefined
): string | undefined {
	if (value === null || value === undefined) return undefined;
	const trimmed = value.trim();
	if (trimmed === "" || isSpaceLocation(trimmed)) return undefined;
	return trimmed;
}

/** Normalizes and validates an optional event location against `NAME_MAX`. */
export function checkLocation(
	value: string | null | undefined
): Result<string | undefined, InputError> {
	const normalized = normalizeLocation(value);
	if (normalized === undefined) return ok(undefined);
	return checkLength(normalized, NAME_MAX).map(() => normalized);
}
