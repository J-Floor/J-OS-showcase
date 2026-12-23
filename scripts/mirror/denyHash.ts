/**
 * How a denylist entry becomes a hash, for the builder. leak-lint reads the
 * same hashes; the gate tests build a list here and scan with it. The recipe
 * for names and emails is the server's, which hashes everyone it knows.
 */
import {
	emailEntry,
	HASH_HEX_LENGTH,
	nameEntry,
	storedEmailEntries,
} from "../../apps/web/convex/lib/privateNames.ts";

export type HashKind = "name" | "email" | "raw";

const MIN_RAW_KEY_LENGTH = 6;
/** Characters that split a whitespace-free run into raw candidates. */
export const RAW_DELIMITERS = new Set("/=:;,?&#@|\\()[]{}<>");
/** Most consecutive delimiter-separated parts the gate joins into one raw candidate. */
export const MAX_RAW_SPAN = 8;
const HASH_LINE = new RegExp(`^[0-9a-f]{${HASH_HEX_LENGTH}}$`);
// oxlint-disable-next-line super-linear-regex -- a leak-gate pattern: changing it changes what the gate finds; lines are short
const EMAIL_ENTRY = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RAW_FORBIDDEN = /[\s"'`]/;

function rawKey(text: string): string {
	return text.trim();
}

function hashEntry(entry: string): string {
	return Bun.CryptoHasher.hash("sha256", entry, "hex").slice(
		0,
		HASH_HEX_LENGTH
	);
}

export function hashKey(kind: HashKind, key: string): string {
	return hashEntry(`${kind}:${key}`);
}

export function isHash(line: string): boolean {
	return HASH_LINE.test(line);
}

/** Hash of a name form, or undefined when the form is too short or too long to match. */
export function nameHash(form: string): string | undefined {
	const entry = nameEntry(form);
	return entry === undefined ? undefined : hashEntry(entry);
}

export function emailHash(email: string): string {
	return hashEntry(emailEntry(email));
}

/** Hashes of a stored email and of every address the gate would extract from it. */
export function storedEmailHashes(value: string): string[] {
	return storedEmailEntries(value).map((entry) => hashEntry(entry));
}

/**
 * Hashes of one hand-typed secret: `raw` when it can be found as a token (no
 * whitespace or quotes, at least 6 characters), `email` when it has that
 * shape, and always its `name` form, so other case, markdown and quoting
 * still match. Empty when no layer could ever match it.
 */
export function rawEntryHashes(entry: string): string[] {
	const key = rawKey(entry);
	if (key === "") return [];
	const hashes: string[] = [];
	if (!RAW_FORBIDDEN.test(key) && key.length >= MIN_RAW_KEY_LENGTH) {
		hashes.push(hashKey("raw", key));
	}
	if (EMAIL_ENTRY.test(key)) hashes.push(emailHash(key));
	const name = nameHash(key);
	if (name !== undefined) hashes.push(name);
	return hashes;
}
