import { createHmac } from "node:crypto";

import {
	isLidUser,
	isPnUser,
	jidDecode,
	jidNormalizedUser,
} from "@whiskeysockets/baileys";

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

/**
 * Stands for a person's phone number, so the app can match its own people
 * without the number ever leaving the server: an HMAC under the shared secret.
 * The app's `senderKeysOf` (convex/lib/chat/senderKey.ts) computes the same.
 * Null for an id that is not a phone number.
 */
export function phoneKey(chatId: string, secret: string): string | null {
	const digits = isPnUser(chatId) ? jidDecode(chatId)?.user : undefined;
	return digits
		? createHmac("sha256", secret).update(`phone:${digits}`).digest("hex")
		: null;
}
