import { ok, err } from "neverthrow";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { StoredMessage } from "../chat.ts";
import type { Parts } from "../parts.ts";
import { luma } from "../sites/luma.ts";
import { MessageStore } from "../store.ts";
import { chatOn } from "../whatsapp/chat.ts";

import { eventsIn } from "./events.ts";

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const NOW = Date.UTC(2026, 10, 28, 12, 0, 0);
const LINK = "https://luma.com/sample-event";
const KEY = `event:${LINK}`;
const PAGE = `<script type="application/ld+json">${JSON.stringify({
	"@type": "Event",
	name: "Demo night",
	startDate: "2027-01-07T18:00:00.000+01:00",
	location: {
		"@type": "Place",
		name: "J floor",
		address: {
			"@type": "PostalAddress",
			streetAddress: "Josefstrasse 206",
			addressLocality: "Zürich",
		},
	},
})}</script>`;

function message(id: string, text: string): StoredMessage {
	return {
		id,
		chatId: "chat-1",
		sentAt: NOW - 60_000,
		senderHash: "hash-a",
		senderName: "Name a",
		text,
		phoneKey: null,
		preview: null,
		quotedId: null,
		mentions: [],
	};
}

/** A model that announces a gathering in any message, and matches it to the first known event when one is known. */
function modelsAnswering(options: { fail?: boolean } = {}) {
	return vi.fn((_state: string, questions: Record<string, unknown>) => {
		if (options.fail)
			return Promise.resolve(
				err({ kind: "request", service: "systemone", message: "down" })
			);
		if ("match" in questions)
			return Promise.resolve(
				ok({
					match: {
						type: "choice",
						choice: "k0",
						probabilities: { k0: 1 },
						confidence: 1,
					},
				})
			);
		return Promise.resolve(
			ok({
				gathering: { type: "noul", noul: 0.9 },
				at_jfloor: { type: "noul", noul: 0.9 },
				kind: {
					type: "choice",
					choice: "new",
					probabilities: { new: 1 },
					confidence: 1,
				},
			})
		);
	});
}

function partsWith(decide: ReturnType<typeof modelsAnswering>): {
	parts: Parts;
	store: MessageStore;
} {
	const store = new MessageStore(":memory:", "");
	const extract = vi.fn(() => Promise.resolve(ok(null)));
	const parts = {
		chat: chatOn(store, { picturesDir: "/unused", senderSalt: "salt" }),
		models: {
			decide,
			extract,
			findSpans: vi.fn(() => Promise.resolve(ok({}))),
			readDates: vi.fn(() => Promise.resolve(ok({}))),
		},
		eventSites: [luma],
		app: {},
	} as unknown as Parts;
	return { parts, store };
}

const COVER = "https://images.lumacdn.com/cover.jpg";
const PAGE_WITH_COVER = `<script type="application/ld+json">${JSON.stringify({
	"@type": "Event",
	name: "Demo night",
	startDate: "2027-01-07T18:00:00.000+01:00",
	image: COVER,
	location: {
		"@type": "Place",
		name: "J floor",
		address: {
			"@type": "PostalAddress",
			streetAddress: "Josefstrasse 206",
			addressLocality: "Zürich",
		},
	},
})}</script>`;

function pageFetch(page = PAGE) {
	vi.stubGlobal("fetch", (url: string) =>
		Promise.resolve(
			url === LINK
				? new Response(page, {
						headers: { "content-type": "text/html" },
					})
				: new Response("", { status: 404 })
		)
	);
}

describe("eventsIn", () => {
	it("gives the models only the messages no site settled", async () => {
		pageFetch();
		const decide = modelsAnswering();
		const { parts, store } = partsWith(decide);
		const messages = [
			message("l1", `Come to ${LINK}`),
			message("t1", "Dinner anyone?"),
		];
		store.add(messages[0]!);
		store.add(messages[1]!);
		const stage = await eventsIn(messages, parts, NOW);
		expect(stage.complete).toBe(true);
		const asked = decide.mock.calls.map(([state]) => state);
		expect(asked.some((state) => state.includes("Dinner anyone?"))).toBe(
			true
		);
		expect(asked.some((state) => state.includes(LINK))).toBe(false);
		expect(stage.found.map((item) => item.suggestion.sourceKey)).toEqual([
			KEY,
		]);
	});

	it("gives the models the site's events as known, so a later message joins that suggestion", async () => {
		pageFetch();
		const decide = modelsAnswering();
		const { parts, store } = partsWith(decide);
		const messages = [
			message("l1", LINK),
			message("t1", "The room changed to level 2"),
		];
		for (const item of messages) store.add(item);
		const stage = await eventsIn(messages, parts, NOW);
		const keys = stage.found.map((item) => item.suggestion.sourceKey);
		expect(keys).toEqual([KEY]);
		expect(
			stage.found[0]?.suggestion.citedMessages.map(
				(cited) => cited.messageId
			)
		).toEqual(["l1", "t1"]);
	});

	it("keeps the site's cover when the models' suggestion with the same key has none", async () => {
		pageFetch(PAGE_WITH_COVER);
		const { parts, store } = partsWith(modelsAnswering());
		const messages = [
			message("l1", LINK),
			message("t1", "The room changed to level 2"),
		];
		for (const item of messages) store.add(item);
		const stage = await eventsIn(messages, parts, NOW);
		expect(stage.found).toHaveLength(1);
		expect(stage.found[0]?.cover).toEqual({
			url: COVER,
			hosts: luma.picturesOn,
		});
	});

	it("fails the whole stage when the models fail, site events included", async () => {
		pageFetch();
		const { parts, store } = partsWith(modelsAnswering({ fail: true }));
		const messages = [message("l1", LINK), message("t1", "Dinner anyone?")];
		for (const item of messages) store.add(item);
		const stage = await eventsIn(messages, parts, NOW);
		expect(stage).toEqual({ found: [], complete: false });
	});
});
