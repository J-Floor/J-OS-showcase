const MENTION = /@(\d{6,})/g;
const UNKNOWN = "someone";

/**
 * Puts names where the chat stores numbers: WhatsApp keeps a mention as the
 * person's id and only shows their name. Works on every text of a suggestion,
 * so a quote still matches the message it comes from.
 */
export function withMentionNames<Value>(
	value: Value,
	nameOf: (digits: string) => string | null
): Value {
	function walk(node: unknown): unknown {
		if (typeof node === "string")
			return node.replaceAll(
				MENTION,
				(_, digits: string) => `@${nameOf(digits) ?? UNKNOWN}`
			);
		if (Array.isArray(node)) return node.map((item) => walk(item));
		return node !== null && typeof node === "object"
			? Object.fromEntries(
					Object.entries(node).map(([key, child]) => [
						key,
						walk(child),
					])
				)
			: node;
	}
	return walk(value) as Value;
}
