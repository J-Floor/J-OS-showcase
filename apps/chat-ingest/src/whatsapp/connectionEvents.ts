import { DisconnectReason } from "@whiskeysockets/baileys";

import type { Config } from "../config.ts";
import { hashOf } from "../hashOf.ts";
import { META_KEYS, RETENTION_MS, type MessageStore } from "../store.ts";

import {
	senderOf,
	toStoredMessage,
	type RawMessage,
} from "./toStoredMessage.ts";

type ListenerStore = Pick<
	MessageStore,
	"add" | "nameSender" | "keySender" | "setMeta" | "getMeta" | "deleteMeta"
>;

type ConnectionUpdate = {
	connection?: string;
	lastDisconnect?: { error?: unknown };
	qr?: string;
};

type ConnectionOutcome = "none" | "reconnect" | "logged-out";

type LinkOutcome = "connect" | "needs-link";

/** An unlinked bot prints its link code, a secret: only into a terminal, never into the service journal. */
export function linkOutcome(
	creds: { me?: unknown },
	isTerminal: boolean
): LinkOutcome {
	return creds.me === undefined && !isTerminal ? "needs-link" : "connect";
}

function statusCodeOf(error: unknown): number | undefined {
	return (error as { output?: { statusCode?: number } } | undefined)?.output
		?.statusCode;
}

function recordDrop(store: ListenerStore, now: number): void {
	store.setMeta(META_KEYS.connected, "0");
	// Kept through failed reconnects, so the extractor sees how long the drop lasts.
	if (store.getMeta(META_KEYS.disconnectedSince) === null)
		store.setMeta(META_KEYS.disconnectedSince, String(now));
}

/** The heartbeat carries these to the board, which then gets the "Chat bot disconnected" alert. */
export function recordLoggedOut(store: ListenerStore, now: number): void {
	recordDrop(store, now);
	store.setMeta(META_KEYS.loggedOut, "1");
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
	if (
		statusCodeOf(update.lastDisconnect?.error) ===
		DisconnectReason.loggedOut
	) {
		recordLoggedOut(store, now);
		return "logged-out";
	}
	recordDrop(store, now);
	return "reconnect";
}

type Routing = Pick<Config, "groupId" | "senderSalt"> & {
	store: ListenerStore;
	now: number;
};

/** History arrives in any order, so an older message never moves the time back. */
function recordLastMessage(store: ListenerStore, sentAt: number): void {
	const last = Number(store.getMeta(META_KEYS.lastMessageAt) ?? 0);
	if (sentAt > last) store.setMeta(META_KEYS.lastMessageAt, String(sentAt));
}

/** Stores the watched group's messages; returns the ones it stored. */
export function routeUpsert(
	messages: RawMessage[],
	routing: Routing
): RawMessage[] {
	const { store } = routing;
	const kept: RawMessage[] = [];
	for (const raw of messages) {
		const stored = toStoredMessage(
			raw,
			routing.groupId,
			routing.senderSalt
		);
		if (!stored || stored.sentAt < routing.now - RETENTION_MS) continue;
		store.add(stored);
		if (stored.senderName !== "")
			store.nameSender(stored.senderHash, stored.senderName);
		recordLastMessage(store, stored.sentAt);
		kept.push(raw);
	}
	return kept;
}

/** The contact fields the bot reads (a subset of Baileys' Contact). */
type RawContact = {
	id?: string | null;
	/** The name people chose for themselves; the phone's address book is never read. */
	notify?: string | null;
};

/** What history brought so far, in memory only: names and messages come in any order. */
export type HistoryPeople = {
	names: Map<string, string>;
	nameless: Set<string>;
};

type HistoryRouting = Routing & {
	people: HistoryPeople;
	personIdOf: (chatId: string) => Promise<string>;
};

/** Senders of the watched group whose messages came without a name. */
function namelessSenders(messages: RawMessage[], groupId: string): string[] {
	return messages.flatMap((raw) => {
		const sender = senderOf(raw);
		return raw.key.remoteJid === groupId && sender && !raw.pushName
			? [sender]
			: [];
	});
}

/**
 * Stores the messages WhatsApp hands over when the bot is linked, then names
 * the senders that came without a name.
 */
export async function routeHistory(
	history: { messages: RawMessage[]; contacts: RawContact[] },
	routing: HistoryRouting
): Promise<void> {
	const { people, personIdOf, senderSalt, store } = routing;
	routeUpsert(history.messages, routing);
	for (const sender of namelessSenders(history.messages, routing.groupId))
		people.nameless.add(sender);
	for (const { id, notify } of history.contacts)
		if (id && notify) people.names.set(id, notify);
	const names = new Map(
		await Promise.all(
			[...people.names].map(
				async ([id, name]) => [await personIdOf(id), name] as const
			)
		)
	);
	await Promise.all(
		[...people.nameless].map(async (sender) => {
			const name = names.get(await personIdOf(sender));
			if (name) store.nameSender(hashOf(senderSalt, sender), name);
		})
	);
}

/** Keys the watched group's senders by phone number, where the bot knows it. */
export async function keySenders(
	messages: RawMessage[],
	routing: Pick<Routing, "groupId" | "senderSalt" | "store"> & {
		phoneKeyOf: (chatId: string) => Promise<string | null>;
	}
): Promise<void> {
	const senders = new Set(
		messages.flatMap((raw) => {
			const sender = senderOf(raw);
			return raw.key.remoteJid === routing.groupId && sender
				? [sender]
				: [];
		})
	);
	await Promise.all(
		[...senders].map(async (sender) => {
			const key = await routing.phoneKeyOf(sender);
			if (key)
				routing.store.keySender(
					hashOf(routing.senderSalt, sender),
					key
				);
		})
	);
}
