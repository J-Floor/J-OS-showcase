import { createHash } from "node:crypto";

/** People are stored as a salted hash of their chat id, never the id. */
export function hashOf(salt: string, chatId: string): string {
	return createHash("sha256").update(`${salt}:${chatId}`).digest("hex");
}
