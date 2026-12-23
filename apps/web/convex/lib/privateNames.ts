/**
 * How a person's name and email become the hashes that leak-lint looks for
 * (https://github.com/stanlrt/leak-lint). The server hashes everyone it knows
 * for the public mirror (`GET /mirror/names`), and `scripts/mirror` hashes
 * hand-typed entries, both with this recipe. The gate tests there scan with
 * leak-lint itself, so a recipe that no longer matches it fails them.
 */
import { normalizeEmail } from "./emailAddress.ts";
import { sha256HexOfText } from "./sha256.ts";

const MAX_NAME_WORDS = 4;
const MIN_NAME_KEY_LENGTH = 6;
/** Hex characters kept from each SHA-256 (64 bits), so the list fits a GitHub secret. */
export const HASH_HEX_LENGTH = 16;
// oxlint-disable-next-line super-linear-regex -- a leak-gate pattern: changing it changes what the gate finds; lines are short
const EMAIL = /[A-Za-z0-9._%+-]+@((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})/g;

export function nameKey(text: string): string {
	const plain = text.normalize("NFKD").replaceAll(/\p{M}/gu, "");
	// oxlint-disable-next-line eslint/no-restricted-properties -- a key to match on, not UI text
	const lower = plain.toLowerCase();
	return lower.replaceAll(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** The text hashed for a name form, or undefined when the form is too short or too long to match. */
export function nameEntry(form: string): string | undefined {
	const key = nameKey(form);
	return key.length < MIN_NAME_KEY_LENGTH ||
		key.split(" ").length > MAX_NAME_WORDS
		? undefined
		: `name:${key}`;
}

/** The text hashed for one email address. */
export function emailEntry(email: string): string {
	return `email:${normalizeEmail(email)}`;
}

/** The texts hashed for a stored email: itself, and every address the gate would extract from it. */
export function storedEmailEntries(value: string): string[] {
	const addresses = [...value.matchAll(EMAIL)].map(([address]) => address);
	return [
		...new Set([value, ...addresses].map((email) => emailEntry(email))),
	];
}

/** Every form of a person's name that is hashed: as typed, first-last, last-first and surname alone. */
export function nameForms(name: string): string[] {
	const words = name.split(/\s+/);
	const first = words[0];
	const last = words[words.length - 1];
	return [name, `${first} ${last}`, `${last} ${first}`, last];
}

export type NamedPerson = {
	email: string;
	firstName: string;
	lastName: string;
};

function entriesOf({ email, firstName, lastName }: NamedPerson): string[] {
	const name = `${firstName} ${lastName}`.trim();
	// One word alone is an account or a nickname, too common to look for.
	const forms = name.includes(" ") ? nameForms(name) : [];
	const names = forms
		.map((form) => nameEntry(form))
		.filter((entry) => entry !== undefined);
	return [...storedEmailEntries(email), ...names];
}

/** The hashes of everyone in `people`, sorted, so their order says nothing about who is who. */
export async function hashesOfPeople(
	people: readonly NamedPerson[]
): Promise<string[]> {
	const entries = new Set(people.flatMap((person) => entriesOf(person)));
	const hashes = await Promise.all(
		[...entries].map((entry) => sha256HexOfText(entry))
	);
	return hashes.map((hash) => hash.slice(0, HASH_HEX_LENGTH)).toSorted();
}
