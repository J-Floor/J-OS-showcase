import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import type { StoredMessage } from "../chat.ts";
import type { ChatSuggestion } from "../contract.ts";
import type { Found } from "../found.ts";
import { pictureFileName } from "../pictureFiles.ts";
import { MessageStore } from "../store.ts";
import { chatOn } from "../whatsapp/chat.ts";

import { coverOf, pictureInChat } from "./pictures.ts";

const COVER = "https://images.lumacdn.com/cover.jpg";
const JPEG = new Uint8Array([1, 2, 3]);

function message(id: string, sentAt: number): StoredMessage {
	return {
		id,
		chatId: "chat-1",
		sentAt,
		senderHash: "hash-a",
		senderName: "Name a",
		text: "Demo night",
		phoneKey: null,
		preview: null,
		quotedId: null,
		mentions: [],
	};
}

function eventFound(ids: string[], cover?: string): Found {
	const suggestion: ChatSuggestion = {
		kind: "event",
		sourceKey: `event:${ids.join(",")}`,
		confidence: 1,
		citedMessages: ids.map((messageId) => ({
			messageId,
			sentAt: 0,
			senderName: "Name a",
			text: "Demo night",
		})),
		payload: {
			name: "Demo night",
			eventKind: "new",
			dateAgreed: true,
			timeGuessed: false,
			atJfloorScore: 1,
		},
	};
	return {
		suggestion,
		...(cover !== undefined && {
			cover: { url: cover, hosts: ["images.lumacdn.com"] },
		}),
	};
}

function fixture() {
	const directory = mkdtempSync(join(tmpdir(), "pictures-"));
	const store = new MessageStore(":memory:", "");
	const chat = chatOn(store, { picturesDir: directory, senderSalt: "salt" });
	return { directory, store, chat };
}

describe("pictureInChat", () => {
	it("gives the picture of the newest cited message that has one", async () => {
		const { directory, store, chat } = fixture();
		writeFileSync(
			join(directory, pictureFileName("old")),
			new Uint8Array([7])
		);
		writeFileSync(
			join(directory, pictureFileName("new")),
			new Uint8Array([8])
		);
		store.add(message("old", 1));
		store.setPicture("old", {
			file: pictureFileName("old"),
			type: "image/png",
		});
		store.add(message("new", 2));
		store.setPicture("new", {
			file: pictureFileName("new"),
			type: "image/png",
		});
		store.add(message("plain", 3));
		const picture = await pictureInChat(
			eventFound(["old", "new", "plain"]),
			chat
		);
		expect(picture).toEqual({
			bytes: new Uint8Array([8]),
			contentType: "image/png",
		});
	});

	it("is null when no cited message has a picture", async () => {
		const { store, chat } = fixture();
		store.add(message("plain", 1));
		expect(await pictureInChat(eventFound(["plain"]), chat)).toBeNull();
	});

	it("is null when the picture file is missing", async () => {
		const { store, chat } = fixture();
		store.add(message("gone", 1));
		store.setPicture("gone", { file: "missing", type: "image/png" });
		expect(await pictureInChat(eventFound(["gone"]), chat)).toBeNull();
	});
});

describe("coverOf", () => {
	it("reads the cover from the site's picture host", async () => {
		const fetch = vi.fn(() =>
			Promise.resolve(
				new Response(JPEG, {
					headers: { "content-type": "image/jpeg" },
				})
			)
		);
		const picture = await coverOf(eventFound(["m1"], COVER), fetch);
		expect(picture).toEqual({ bytes: JPEG, contentType: "image/jpeg" });
	});

	it("is null, and does not fetch, for an event with no cover", async () => {
		const fetch = vi.fn();
		expect(await coverOf(eventFound(["m1"]), fetch)).toBeNull();
		expect(fetch).not.toHaveBeenCalled();
	});

	it("is null when the cover cannot be read", async () => {
		const fetch = vi.fn(() =>
			Promise.resolve(new Response("", { status: 500 }))
		);
		expect(await coverOf(eventFound(["m1"], COVER), fetch)).toBeNull();
	});

	it("refuses a cover from a host that is not the site's picture host, without fetching it", async () => {
		const fetch = vi.fn();
		const found: Found = {
			...eventFound(["m1"]),
			cover: { url: COVER, hosts: ["pictures.events.example"] },
		};
		expect(await coverOf(found, fetch)).toBeNull();
		expect(fetch).not.toHaveBeenCalled();
	});
});
