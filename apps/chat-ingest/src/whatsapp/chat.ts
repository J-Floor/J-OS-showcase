import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { Result, ResultAsync } from "neverthrow";

import type { Chat, Connection, StoredMessage } from "../chat.ts";
import type { Config } from "../config.ts";
import { hashOf } from "../hashOf.ts";
import { purgePictures } from "../pictureFiles.ts";
import { META_KEYS, MessageStore, RETENTION_MS, storeError } from "../store.ts";

/** Connected while the socket is open, and through a drop shorter than the grace period. */
const DISCONNECTED_GRACE_MS = 3_600_000;

function isConnected(store: MessageStore, now: number): boolean {
	if (store.getMeta(META_KEYS.connected) === "1") return true;
	const since = Number(
		store.getMeta(META_KEYS.disconnectedSince) ?? Number.NaN
	);
	return Number.isFinite(since) && now - since < DISCONNECTED_GRACE_MS;
}

/** The WhatsApp group the bot reads, as the chat the extraction sees. Opens the message store. */
export function whatsApp(config: Config): Chat {
	return chatOn(new MessageStore(config.dbPath, config.groupId), config);
}

/** The chat the extraction sees, over a store that is already open. */
export function chatOn(
	store: MessageStore,
	config: Pick<Config, "picturesDir" | "senderSalt">
): Chat {
	const picturesDirectory = config.picturesDir;
	return {
		unread: (limit) => store.unprocessed(limit),
		since: (sentAt) => store.since(sentAt),
		byIds: (ids) => store.byIds(ids),
		pictureOf: async (message: StoredMessage) => {
			if (message.picture === undefined) return null;
			const bytes = await ResultAsync.fromPromise(
				readFile(join(picturesDirectory, message.picture.file)),
				() => null
			);
			return bytes.isOk()
				? {
						bytes: new Uint8Array(bytes.value),
						contentType: message.picture.type,
					}
				: null;
		},
		nameOfMention: (digits) =>
			store.nameOfSender(hashOf(config.senderSalt, `${digits}@lid`)),
		markRead: (ids) => store.markProcessed(ids),
		forget: (now) =>
			Result.fromThrowable(() => {
				store.purgeOlderThan(now - RETENTION_MS);
				purgePictures(picturesDirectory, store.ids());
			}, storeError)(),
		connection: (now): Connection => {
			const lastMessageAt = Number(
				store.getMeta(META_KEYS.lastMessageAt) ?? Number.NaN
			);
			return {
				connected: isConnected(store, now),
				loggedOut: store.getMeta(META_KEYS.loggedOut) === "1",
				...(Number.isFinite(lastMessageAt) ? { lastMessageAt } : {}),
			};
		},
		notes: {
			get: (key) => store.getMeta(key),
			set: (key, value) => {
				store.setMeta(key, value);
			},
		},
		close: () => {
			store.close();
		},
	};
}
