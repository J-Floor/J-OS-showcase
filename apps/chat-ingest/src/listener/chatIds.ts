import { isLidUser, jidNormalizedUser } from "@whiskeysockets/baileys";

/**
 * One id per person: their phone id when the bot knows it, as names and
 * messages can carry different ids. Only this direction is looked up, since the
 * library answers it from its own store; the other asks WhatsApp's servers.
 */
export async function personIdOf(
	chatId: string,
	phoneIdOf: (lid: string) => Promise<string | null>
): Promise<string> {
	const phoneId = isLidUser(chatId) ? await phoneIdOf(chatId) : null;
	return jidNormalizedUser(phoneId ?? chatId);
}
