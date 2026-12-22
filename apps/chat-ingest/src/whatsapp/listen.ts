/* oxlint-disable eslint/no-console -- the listener is a CLI service; it logs ids and states only */
import makeWASocket, {
	type BaileysEventMap,
	downloadMediaMessage,
	type WAMessage,
	useSqliteAuthState,
} from "@whiskeysockets/baileys";

import { describeConfigError, loadConfig } from "../config.ts";
import { MessageStore } from "../store.ts";

import { openAuthDatabase } from "./authDatabase.ts";
import { personIdOf, phoneKey } from "./chatIds.ts";
import {
	applyConnectionUpdate,
	type HistoryPeople,
	keySenders,
	linkOutcome,
	recordLoggedOut,
	routeHistory,
	routeUpsert,
} from "./connectionEvents.ts";
import { keepPictures } from "./pictures.ts";
import { quietConsole } from "./quietLibraries.ts";
import { describeGroups, readOnly } from "./readOnly.ts";
import { socketOptions } from "./socketOptions.ts";

const RECONNECT_MS = 5000;
const NEEDS_A_PERSON_EXIT = 3;
const CONNECT_FAILED_EXIT = 1;

/** Starts the listener: it stays connected, stores the group's messages and never sends one. */
// oxlint-disable-next-line eslint/max-lines-per-function -- one closure over the socket and its events; a split would pass the socket around
export function startListener(
	environment: Record<string, string | undefined>
): void {
	quietConsole(console);
	const loaded = loadConfig(environment);
	if (loaded.isErr()) {
		console.error(describeConfigError(loaded.error));
		process.exit(CONNECT_FAILED_EXIT);
	}
	const config = loaded.value;
	const store = new MessageStore(config.dbPath, config.groupId);
	/** Opened once: connect() runs again on every reconnect. */
	const authDatabase = openAuthDatabase(config.authDbPath);
	const { isDiscovery, groupId, senderSalt } = config;
	let areGroupsListed = false;
	const people: HistoryPeople = { names: new Map(), nameless: new Set() };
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
		const connection = makeWASocket({ ...socketOptions, auth: state });
		const { lidMapping } = connection.signalRepository;
		const socket = readOnly(connection);
		socket.ev.on("creds.update", () => {
			void saveCreds();
		});
		socket.ev.on("connection.update", onConnectionUpdate);
		if (isDiscovery) {
			listGroupsOnce(socket);
			return;
		}
		// Live messages and the ones that arrived while the bot was offline.
		socket.ev.on("messages.upsert", ({ messages }) => {
			const stored = routeUpsert(messages, routing());
			keyed(messages);
			pictures(stored);
		});
		/** Pictures are kept after their messages are stored; a failure only counts. */
		function pictures(stored: Parameters<typeof keepPictures>[0]): void {
			void keepPictures(stored, {
				directory: config.picturesDir,
				store,
				// Without the socket this sends nothing: the CDN is read, never the chat.
				download: async (raw) =>
					(await downloadMediaMessage(
						raw as unknown as WAMessage,
						"stream",
						{}
					)) as AsyncIterable<Uint8Array>,
			}).then((tally) => {
				if (tally.failed > 0)
					console.error(
						`${tally.failed} pictures could not be kept.`
					);
			});
		}
		function known(chatId: string): Promise<string> {
			return personIdOf(chatId, (lid) => lidMapping.getPNForLID(lid));
		}
		function keyed(messages: Parameters<typeof keySenders>[0]): void {
			keySenders(messages, {
				groupId,
				senderSalt,
				store,
				phoneKeyOf: async (chatId) =>
					phoneKey(await known(chatId), config.ingestSecret),
			}).catch(() => {
				console.error("Some senders could not be matched to a number.");
			});
		}
		socket.ev.on("messaging-history.set", (history) => {
			routeHistory(history, {
				...routing(),
				people,
				personIdOf: known,
			}).catch(() => {
				console.error("Some names in the history could not be read.");
			});
			keyed(history.messages);
		});
	}

	/** Discovery: prints the groups the phone is in, so a person can pick one. */
	function listGroupsOnce(
		socket: ReturnType<typeof readOnly<ReturnType<typeof makeWASocket>>>
	): void {
		socket.ev.on("connection.update", ({ connection }) => {
			if (connection !== "open" || areGroupsListed) return;
			areGroupsListed = true;
			socket.groups().then(
				(groups) => {
					for (const line of describeGroups(groups))
						console.log(line);
					console.log("Done. Stop with Ctrl+C.");
				},
				() => {
					console.error("Could not read the groups. Try again.");
				}
			);
		});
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

	function routing(): Parameters<typeof routeUpsert>[1] {
		return {
			groupId,
			senderSalt,
			store,
			now: Date.now(),
		};
	}

	connectOrExit();
}
