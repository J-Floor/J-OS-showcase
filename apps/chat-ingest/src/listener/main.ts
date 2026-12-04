/* eslint-disable no-console -- the listener is a CLI service; it logs ids and states only */
import makeWASocket, {
	Browsers,
	DisconnectReason,
	useMultiFileAuthState,
} from "@whiskeysockets/baileys";

import { loadConfig } from "../config.ts";
import { META_KEYS, MessageStore } from "../store.ts";

import { readOnly } from "./readOnly.ts";
import { toStoredMessage } from "./toStoredMessage.ts";

const RECONNECT_MS = 5000;
const LOGGED_OUT_EXIT = 3;
const CONNECT_FAILED_EXIT = 1;

const config = loadConfig(process.env);
const store = new MessageStore(config.dbPath);
const groupIdsSeen = new Set<string>();
if (config.isDiscovery) console.log("discovery mode: nothing is stored");

/** systemd restarts the unit; the error itself is not logged, as it may quote what the socket received. */
function connectOrExit(): void {
	connect().catch(() => {
		console.error("Could not connect. Exiting for a restart.");
		process.exit(CONNECT_FAILED_EXIT);
	});
}

async function connect(): Promise<void> {
	const { state, saveCreds } = await useMultiFileAuthState(config.authDir);
	const socket = readOnly(
		makeWASocket({
			auth: state,
			browser: Browsers.macOS("Desktop"),
			markOnlineOnConnect: false,
			syncFullHistory: false,
		})
	);
	socket.ev.on("creds.update", () => {
		void saveCreds();
	});
	socket.ev.on("connection.update", ({ connection, lastDisconnect, qr }) => {
		if (qr) {
			// The QR is the link code, printed for the person relinking the bot on the server. Not chat content.
			console.log(
				`Scan this code in the bot phone's Linked devices: ${qr}`
			);
		}
		if (connection === "open") {
			store.setMeta(META_KEYS.connected, "1");
			store.setMeta(META_KEYS.loggedOut, "0");
			store.deleteMeta(META_KEYS.disconnectedSince);
		}
		if (connection !== "close") return;
		store.setMeta(META_KEYS.connected, "0");
		// Kept through failed reconnects, so the extractor sees how long the drop lasts.
		if (store.getMeta(META_KEYS.disconnectedSince) === null)
			store.setMeta(META_KEYS.disconnectedSince, String(Date.now()));
		const code = (
			lastDisconnect?.error as
				| { output?: { statusCode?: number } }
				| undefined
		)?.output?.statusCode;
		if (code === DisconnectReason.loggedOut) {
			store.setMeta(META_KEYS.loggedOut, "1");
			console.error("Logged out. Relink the bot (see the runbook).");
			process.exit(LOGGED_OUT_EXIT);
		}
		setTimeout(connectOrExit, RECONNECT_MS);
	});
	socket.ev.on("messages.upsert", ({ messages, type }) => {
		if (type !== "notify") return;
		for (const raw of messages) {
			if (config.isDiscovery) {
				// One-time setup: ids only, never text. Nothing is stored.
				const jid = raw.key.remoteJid;
				if (jid?.endsWith("@g.us") && !groupIdsSeen.has(jid)) {
					groupIdsSeen.add(jid);
					console.log(`group id seen: ${jid}`);
				}
				continue;
			}
			const stored = toStoredMessage(
				raw,
				config.groupId,
				config.senderSalt
			);
			if (!stored) continue;
			store.add(stored);
			store.setMeta(META_KEYS.lastMessageAt, String(stored.sentAt));
		}
	});
}

connectOrExit();
