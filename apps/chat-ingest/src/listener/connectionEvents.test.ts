import { DisconnectReason } from "@whiskeysockets/baileys";
import { afterEach, describe, expect, it, vi } from "vitest";

import { META_KEYS, MessageStore } from "../store.ts";

import {
	applyConnectionUpdate,
	linkOutcome,
	recordLoggedOut,
	routeUpsert,
} from "./connectionEvents.ts";

const GROUP = "123@g.us";
const base = { isDiscovery: false, groupId: GROUP, senderSalt: "salt" };
function routing(
	overrides: Partial<Parameters<typeof routeUpsert>[1]> & {
		store: MessageStore;
	}
) {
	return {
		...base,
		groupIdsSeen: new Set<string>(),
		reportGroup: vi.fn(),
		...overrides,
	};
}
let store: MessageStore | undefined;
afterEach(() => {
	store?.close();
	store = undefined;
});

function text(id: string, jid: string) {
	return {
		key: { remoteJid: jid, id, participant: "member@example.com" },
		pushName: "Ada Example",
		messageTimestamp: 1_790_000_000,
		message: { conversation: `text ${id}` },
	};
}

describe("applyConnectionUpdate", () => {
	it("marks the link connected and clears the drop time when it opens", () => {
		store = new MessageStore(":memory:");
		store.setMeta(META_KEYS.disconnectedSince, "5");
		store.setMeta(META_KEYS.loggedOut, "1");
		expect(applyConnectionUpdate({ connection: "open" }, store, 9)).toBe(
			"none"
		);
		expect(store.getMeta(META_KEYS.connected)).toBe("1");
		expect(store.getMeta(META_KEYS.loggedOut)).toBe("0");
		expect(store.getMeta(META_KEYS.disconnectedSince)).toBeNull();
	});
	it("ignores updates that are neither open nor close", () => {
		store = new MessageStore(":memory:");
		expect(
			applyConnectionUpdate({ connection: "connecting" }, store, 1)
		).toBe("none");
		expect(store.getMeta(META_KEYS.connected)).toBeNull();
	});
	it("keeps the first drop time through repeated closes and asks for a reconnect", () => {
		store = new MessageStore(":memory:");
		expect(applyConnectionUpdate({ connection: "close" }, store, 100)).toBe(
			"reconnect"
		);
		applyConnectionUpdate({ connection: "close" }, store, 200);
		expect(store.getMeta(META_KEYS.connected)).toBe("0");
		expect(store.getMeta(META_KEYS.disconnectedSince)).toBe("100");
	});
	it("flags a logged-out close instead of reconnecting", () => {
		store = new MessageStore(":memory:");
		const lastDisconnect = {
			error: { output: { statusCode: DisconnectReason.loggedOut } },
		};
		expect(
			applyConnectionUpdate(
				{ connection: "close", lastDisconnect },
				store,
				1
			)
		).toBe("logged-out");
		expect(store.getMeta(META_KEYS.loggedOut)).toBe("1");
	});
});

describe("routeUpsert", () => {
	it("stores watched-group text and records the last message time", () => {
		store = new MessageStore(":memory:");
		routeUpsert(
			[text("a", GROUP), text("b", "other@g.us")],
			routing({ store })
		);
		expect(store.unprocessed(10).map((item) => item.id)).toEqual(["a"]);
		expect(store.getMeta(META_KEYS.lastMessageAt)).toBe("1790000000000");
	});
	it("reports each group id once in discovery mode and stores nothing", () => {
		store = new MessageStore(":memory:");
		const reportGroup = vi.fn();
		routeUpsert(
			[
				text("a", GROUP),
				text("b", GROUP),
				text("c", "person@s.whatsapp.net"),
			],
			routing({ store, isDiscovery: true, reportGroup })
		);
		expect(reportGroup).toHaveBeenCalledTimes(1);
		expect(reportGroup).toHaveBeenCalledWith(GROUP);
		expect(store.unprocessed(10)).toEqual([]);
	});
});

describe("linkOutcome", () => {
	it.each([
		{
			me: { id: "person@s.whatsapp.net" },
			isTerminal: false,
			outcome: "connect",
		},
		{
			me: { id: "person@s.whatsapp.net" },
			isTerminal: true,
			outcome: "connect",
		},
		{ me: undefined, isTerminal: true, outcome: "connect" },
		{ me: undefined, isTerminal: false, outcome: "needs-link" },
	])(
		"me $me, terminal $isTerminal: $outcome",
		({ me, isTerminal, outcome }) => {
			expect(linkOutcome({ me }, isTerminal)).toBe(outcome);
		}
	);
});

describe("recordLoggedOut", () => {
	it("reports the bot logged out and disconnected since now", () => {
		store = new MessageStore(":memory:");
		store.setMeta(META_KEYS.connected, "1");
		recordLoggedOut(store, 300);
		expect(store.getMeta(META_KEYS.connected)).toBe("0");
		expect(store.getMeta(META_KEYS.loggedOut)).toBe("1");
		expect(store.getMeta(META_KEYS.disconnectedSince)).toBe("300");
	});
	it("keeps an earlier drop time", () => {
		store = new MessageStore(":memory:");
		store.setMeta(META_KEYS.disconnectedSince, "100");
		recordLoggedOut(store, 300);
		expect(store.getMeta(META_KEYS.disconnectedSince)).toBe("100");
	});
});
