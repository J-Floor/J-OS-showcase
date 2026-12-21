import type { Doc } from "../../_generated/dataModel";

const SWISS_PREFIX = "41";
const MIN_DIGITS = 8;
const HEX = 16;

/** A phone number as WhatsApp writes it: country code first, digits only.
 *  Null when the text is no phone number or its country is unclear. */
export function phoneDigits(phone: string): string | null {
	const compact = phone.replaceAll("(0)", "").replaceAll(/[^\d+]/g, "");
	const digits = internationalDigits(compact);
	return digits !== null && digits.length >= MIN_DIGITS ? digits : null;
}

function internationalDigits(compact: string): string | null {
	if (compact.startsWith("+")) return compact.slice(1);
	if (compact.startsWith("00")) return compact.slice(2);
	return compact.startsWith("0")
		? `${SWISS_PREFIX}${compact.slice(1)}`
		: null;
}

/** How the bot names a sender without sending their number: an HMAC of it
 *  under the shared secret. The bot's `phoneKey` computes the same. */
export async function senderKeysOf(
	people: Doc<"people">[],
	secret: string
): Promise<Map<string, Doc<"people">>> {
	const encoder = new TextEncoder();
	const key = await crypto.subtle.importKey(
		"raw",
		encoder.encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"]
	);
	const byKey = new Map<string, Doc<"people">>();
	const shared = new Set<string>();
	for (const person of people) {
		const digits = person.phone ? phoneDigits(person.phone) : null;
		if (digits === null) continue;
		const signed = await crypto.subtle.sign(
			"HMAC",
			key,
			encoder.encode(`phone:${digits}`)
		);
		const senderKey = Array.from(new Uint8Array(signed), (byte) =>
			byte.toString(HEX).padStart(2, "0")
		).join("");
		if (byKey.has(senderKey)) shared.add(senderKey);
		byKey.set(senderKey, person);
	}
	// A number two people gave names neither of them.
	for (const senderKey of shared) byKey.delete(senderKey);
	return byKey;
}
