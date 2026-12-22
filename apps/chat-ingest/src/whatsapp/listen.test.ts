import { EventEmitter } from "node:events";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DisconnectReason } from "@whiskeysockets/baileys";
import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	type MockInstance,
	vi,
} from "vitest";

import { META_KEYS, MessageStore } from "../store.ts";

import { startListener } from "./listen.ts";

/** The chat library, faked: no test opens a connection. */
const library = vi.hoisted(() => ({
	makeSocket: vi.fn(),
	authState: vi.fn(),
	download: vi.fn(),
}));
vi.mock("@whiskeysockets/baileys", async (importOriginal) => ({
	...(await importOriginal<object>()),
	default: library.makeSocket,
	useSqliteAuthState: library.authState,
	downloadMediaMessage: library.download,
}));

const GROUP = "group@example.com";
const SENDER = "member@example.com";
const NOW = Date.UTC(2026, 11, 22, 10);
const NEEDS_A_PERSON = 3;
const FAILED = 1;

function said(
	id: string,
	message: object = { conversation: `text ${id}` },
	name = "Ada Example"
) {
	return {
		key: { remoteJid: GROUP, id, participant: SENDER },
		pushName: name,
		messageTimestamp: NOW / 1000,
		message,
	};
}

/** A socket whose events the test sends. */
function fakeSocket() {
	const socket = {
		ev: new EventEmitter(),
		end: vi.fn(),
		sendMessage: vi.fn(),
		groupFetchAllParticipating: vi.fn(() =>
			Promise.resolve({
				[GROUP]: { id: GROUP, subject: "Sample group", size: 4 },
			})
		),
		signalRepository: {
			lidMapping: { getPNForLID: vi.fn(() => Promise.resolve(null)) },
		},
	};
	library.makeSocket.mockReturnValue(socket);
	return socket;
}

let environment: Record<string, string>;
let stores: MessageStore[];
let wasTerminal: boolean;
let exit: MockInstance<typeof process.exit>;

/** What the listener stored, read through a second connection. */
function stored(): MessageStore {
	const store = new MessageStore(environment.CHAT_DB_PATH ?? "", GROUP);
	stores.push(store);
	return store;
}

function printed(method: "log" | "error"): string {
	return vi.mocked(console[method]).mock.calls.flat().join("\n");
}

/** Starts the listener and waits until it has asked for a connection. */
async function listening(extra: Record<string, string> = {}) {
	const socket = fakeSocket();
	startListener({ ...environment, ...extra });
	await vi.waitFor(() => {
		expect(socket.ev.listenerCount("connection.update")).toBeGreaterThan(0);
	});
	return socket;
}

beforeEach(() => {
	const directory = mkdtempSync(join(tmpdir(), "listen-"));
	environment = {
		CHAT_GROUP_ID: GROUP,
		CHAT_CONVEX_SITE_URL: "https://convex.example.com",
		CHAT_INGEST_SECRET: "made-up",
		CHAT_SENDER_SALT: "salt",
		CHAT_DB_PATH: join(directory, "messages.db"),
		CHAT_AUTH_DB_PATH: join(directory, "auth.db"),
	};
	stores = [];
	wasTerminal = process.stdout.isTTY;
	process.stdout.isTTY = false;
	vi.spyOn(Date, "now").mockReturnValue(NOW);
	// The listener silences the last three: a spy puts them back after the test.
	for (const method of ["log", "error", "debug", "info", "warn"] as const)
		vi.spyOn(console, method).mockReturnValue();
	// The first exit stops the code after it, as a real one does.
	exit = vi
		.spyOn(process, "exit")
		.mockReturnValue(undefined as never)
		.mockImplementationOnce((code) => {
			throw new Error(`exit ${code}`);
		});
	library.authState.mockResolvedValue({
		state: { creds: { me: { id: "bot" } } },
		saveCreds: vi.fn(() => Promise.resolve()),
	});
});

afterEach(() => {
	for (const store of stores) store.close();
	process.stdout.isTTY = wasTerminal;
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

describe("startListener", () => {
	it("stops when a setting is missing, and names it", () => {
		expect(() => {
			startListener({ ...environment, CHAT_SENDER_SALT: "" });
		}).toThrow("exit 1");
		expect(printed("error")).toContain("CHAT_SENDER_SALT");
	});

	it("stops for a person when the bot is not linked, and prints no code", async () => {
		library.authState.mockResolvedValue({ state: { creds: {} } });
		fakeSocket();
		startListener(environment);
		await vi.waitFor(() => {
			expect(exit).toHaveBeenCalled();
		});
		expect(exit).toHaveBeenNthCalledWith(1, NEEDS_A_PERSON);
		expect(library.makeSocket).not.toHaveBeenCalled();
		expect(stored().getMeta(META_KEYS.loggedOut)).toBe("1");
	});

	it("exits for a restart when it cannot connect, without printing the error", async () => {
		library.authState.mockRejectedValue(new Error("chat words"));
		exit.mockReset().mockReturnValue(undefined as never);
		startListener(environment);
		await vi.waitFor(() => {
			expect(exit).toHaveBeenCalledWith(FAILED);
		});
		expect(printed("error")).not.toContain("chat words");
	});

	it("stores the group's messages and never sends one", async () => {
		const socket = await listening();
		socket.ev.emit("messages.upsert", { messages: [said("m1")] });
		expect(stored().ids()).toEqual(["m1"]);
		expect(socket.sendMessage).not.toHaveBeenCalled();
	});

	it("counts a picture that cannot be kept, and keeps its message", async () => {
		library.download.mockRejectedValue(new Error("gone"));
		const socket = await listening();
		const image = { mimetype: "image/jpeg", caption: "Demo night" };
		socket.ev.emit("messages.upsert", {
			messages: [said("m1", { imageMessage: image })],
		});
		await vi.waitFor(() => {
			expect(printed("error")).toContain("1 pictures could not be kept.");
		});
		expect(stored().ids()).toEqual(["m1"]);
	});

	it("stores the history and names its senders", async () => {
		const socket = await listening();
		socket.ev.emit("messaging-history.set", {
			messages: [said("m1", undefined, "")],
			contacts: [{ id: SENDER, notify: "Bo Example" }],
		});
		await vi.waitFor(() => {
			expect(stored().byIds(["m1"])[0]?.senderName).toBe("Bo Example");
		});
	});

	it("saves the link's keys when they change", async () => {
		const saveCreds = vi.fn(() => Promise.resolve());
		library.authState.mockResolvedValue({
			state: { creds: { me: { id: "bot" } } },
			saveCreds,
		});
		const socket = await listening();
		socket.ev.emit("creds.update", {});
		expect(saveCreds).toHaveBeenCalledTimes(1);
	});

	it("prints the link code only into a terminal", async () => {
		const socket = await listening();
		socket.ev.emit("connection.update", { qr: "made-up-code" });
		expect(printed("log")).not.toContain("made-up-code");
		process.stdout.isTTY = true;
		socket.ev.emit("connection.update", { qr: "made-up-code" });
		expect(printed("log")).toContain("made-up-code");
	});

	it("stops for a person when WhatsApp logs the bot out", async () => {
		const socket = await listening();
		const error = { output: { statusCode: DisconnectReason.loggedOut } };
		expect(() =>
			socket.ev.emit("connection.update", {
				connection: "close",
				lastDisconnect: { error },
			})
		).toThrow("exit 3");
	});

	it("connects again five seconds after a dropped connection", async () => {
		const socket = await listening();
		vi.useFakeTimers();
		socket.ev.emit("connection.update", { connection: "close" });
		await vi.advanceTimersByTimeAsync(4999);
		expect(library.makeSocket).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(library.makeSocket).toHaveBeenCalledTimes(2);
	});
});

describe("startListener in discovery mode", () => {
	it("lists the groups once and stores nothing", async () => {
		const socket = await listening({ CHAT_DISCOVER: "1" });
		socket.ev.emit("messages.upsert", { messages: [said("m1")] });
		socket.ev.emit("connection.update", { connection: "open" });
		socket.ev.emit("connection.update", { connection: "open" });
		await vi.waitFor(() => {
			expect(printed("log")).toContain("Sample group");
		});
		expect(socket.groupFetchAllParticipating).toHaveBeenCalledTimes(1);
		expect(stored().ids()).toEqual([]);
	});

	it("says so when the groups cannot be read", async () => {
		const socket = await listening({ CHAT_DISCOVER: "1" });
		socket.groupFetchAllParticipating.mockRejectedValue(new Error("no"));
		socket.ev.emit("connection.update", { connection: "open" });
		await vi.waitFor(() => {
			expect(printed("error")).toContain("Could not read the groups");
		});
	});
});
