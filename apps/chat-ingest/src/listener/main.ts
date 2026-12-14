/* oxlint-disable eslint/no-console -- the listener is a CLI service; it logs ids and states only */
import makeWASocket, {
	type BaileysEventMap,
	Browsers,
	useSqliteAuthState,
} from "@whiskeysockets/baileys";

import { describeConfigError, loadConfig } from "../config.ts";
import { MessageStore } from "../store.ts";

import { openAuthDatabase } from "./authDatabase.ts";
import {
	applyConnectionUpdate,
	linkOutcome,
	recordLoggedOut,
	routeUpsert,
} from "./connectionEvents.ts";
import { readOnly } from "./readOnly.ts";

const RECONNECT_MS = 5000;
const NEEDS_A_PERSON_EXIT = 3;
const CONNECT_FAILED_EXIT = 1;

const loaded = loadConfig(process.env);
if (loaded.isErr()) {
	console.error(describeConfigError(loaded.error));
	process.exit(CONNECT_FAILED_EXIT);
}
const config = loaded.value;
const store = new MessageStore(config.dbPath);
/** Opened once: connect() runs again on every reconnect. */
const authDatabase = openAuthDatabase(config.authDbPath);
const { isDiscovery, groupId, senderSalt } = config;
const groupIdsSeen = new Set<string>();
if (isDiscovery) console.log("discovery mode: nothing is stored");

/** systemd restarts the unit; the error itself is not logged, as it may quote what the socket received. */
function connectOrExit(): void {
	connect().catch(() => {
		console.error("Could not connect. Exiting for a restart.");
		process.exit(CONNECT_FAILED_EXIT);
	});
}

async function connect(): Promise<void> {
	const { state, saveCreds } = await useSqliteAuthState({
		dbPath: config.authDbPath,
		database: authDatabase,
	});
	if (linkOutcome(state.creds, process.stdout.isTTY) === "needs-link") {
		recordLoggedOut(store, Date.now());
		console.error(
			"Not linked. Link the bot in a terminal (see the runbook)."
		);
		process.exit(NEEDS_A_PERSON_EXIT);
	}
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
	socket.ev.on("connection.update", onConnectionUpdate);
	socket.ev.on("messages.upsert", onUpsert);
}

function onConnectionUpdate(
	update: BaileysEventMap["connection.update"]
): void {
	if (update.qr && process.stdout.isTTY) {
		// The QR is the link code, printed for the person relinking the bot on the server. Not chat content.
		console.log(
			`Scan this code in the bot phone's Linked devices: ${update.qr}`
		);
	}
	const outcome = applyConnectionUpdate(update, store, Date.now());
	if (outcome === "logged-out") {
		console.error("Logged out. Relink the bot (see the runbook).");
		process.exit(NEEDS_A_PERSON_EXIT);
	}
	if (outcome === "reconnect") setTimeout(connectOrExit, RECONNECT_MS);
}

function onUpsert({
	messages,
	type,
}: BaileysEventMap["messages.upsert"]): void {
	if (type !== "notify") return;
	routeUpsert(messages, {
		isDiscovery,
		groupId,
		senderSalt,
		store,
		groupIdsSeen,
		reportGroup: (jid) => {
			console.log(`group id seen: ${jid}`);
		},
	});
}

connectOrExit();
