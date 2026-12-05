import { DisconnectReason } from "@whiskeysockets/baileys";

import type { Config } from "../config.ts";
import { META_KEYS, type MessageStore } from "../store.ts";

import { toStoredMessage, type RawMessage } from "./toStoredMessage.ts";

type ListenerStore = Pick<
	MessageStore,
	"add" | "setMeta" | "getMeta" | "deleteMeta"
>;

type ConnectionUpdate = {
	connection?: string;
	lastDisconnect?: { error?: unknown };
	qr?: string;
};

type ConnectionOutcome = "none" | "reconnect" | "logged-out";

function statusCodeOf(error: unknown): number | undefined {
	return (error as { output?: { statusCode?: number } } | undefined)?.output
		?.statusCode;
}

/** Records what the socket reported in the meta table and says what the listener does next. */
export function applyConnectionUpdate(
	update: ConnectionUpdate,
	store: ListenerStore,
	now: number
): ConnectionOutcome {
	if (update.connection === "open") {
		store.setMeta(META_KEYS.connected, "1");
		store.setMeta(META_KEYS.loggedOut, "0");
		store.deleteMeta(META_KEYS.disconnectedSince);
	}
	if (update.connection !== "close") return "none";
	store.setMeta(META_KEYS.connected, "0");
	// Kept through failed reconnects, so the extractor sees how long the drop lasts.
	if (store.getMeta(META_KEYS.disconnectedSince) === null)
		store.setMeta(META_KEYS.disconnectedSince, String(now));
	if (
		statusCodeOf(update.lastDisconnect?.error) ===
		DisconnectReason.loggedOut
	) {
		store.setMeta(META_KEYS.loggedOut, "1");
		return "logged-out";
	}
	return "reconnect";
}

type Routing = Pick<Config, "isDiscovery" | "groupId" | "senderSalt"> & {
	store: ListenerStore;
	groupIdsSeen: Set<string>;
	reportGroup: (jid: string) => void;
};

/** Stores the watched group's messages; in discovery mode it only reports each group id once and stores nothing. */
export function routeUpsert(messages: RawMessage[], routing: Routing): void {
	const { store, groupIdsSeen } = routing;
	for (const raw of messages) {
		if (routing.isDiscovery) {
			// One-time setup: ids only, never text. Nothing is stored.
			const jid = raw.key.remoteJid;
			if (jid?.endsWith("@g.us") && !groupIdsSeen.has(jid)) {
				groupIdsSeen.add(jid);
				routing.reportGroup(jid);
			}
			continue;
		}
		const stored = toStoredMessage(
			raw,
			routing.groupId,
			routing.senderSalt
		);
		if (!stored) continue;
		store.add(stored);
		store.setMeta(META_KEYS.lastMessageAt, String(stored.sentAt));
	}
}
