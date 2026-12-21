import { describe, expect, it } from "vitest";

import { toStoredMessage } from "./toStoredMessage.ts";

const GROUP = "group-test@example.com";
const base = {
	key: {
		remoteJid: GROUP,
		id: "msg-1",
		participant: "member-a@example.com",
		fromMe: false,
	},
	pushName: "Ada Example",
	messageTimestamp: 1_790_000_000,
	message: { conversation: "Demo night Thursday 18:30" },
};

describe("toStoredMessage", () => {
	it("keeps a text message from the watched group", () => {
		const stored = toStoredMessage(base, GROUP, "salt");
		expect(stored).toMatchObject({
			id: "msg-1",
			sentAt: 1_790_000_000_000,
			senderName: "Ada Example",
			text: "Demo night Thursday 18:30",
			quotedId: null,
			mentions: [],
		});
		expect(stored?.senderHash).toMatch(/^[0-9a-f]{64}$/);
		expect(stored?.senderHash).not.toContain("member-a");
	});
	it("takes the sender from beside the key, where history keeps it", () => {
		const { participant, ...key } = base.key;
		const live = toStoredMessage(base, GROUP, "salt");
		expect(
			toStoredMessage({ ...base, key, participant }, GROUP, "salt")
		).toEqual(live);
		expect(toStoredMessage({ ...base, key }, GROUP, "salt")).toBeNull();
	});
	it("reads a disappearing message", () => {
		const message = { ephemeralMessage: { message: base.message } };
		expect(toStoredMessage({ ...base, message }, GROUP, "salt")?.text).toBe(
			base.message.conversation
		);
	});
	it("reads extended text, the quoted id and mentions", () => {
		const stored = toStoredMessage(
			{
				...base,
				message: {
					extendedTextMessage: {
						text: "agreed",
						contextInfo: {
							stanzaId: "msg-0",
							mentionedJid: ["member-b@example.com"],
						},
					},
				},
			},
			GROUP,
			"salt"
		);
		const memberB = toStoredMessage(
			{
				...base,
				key: { ...base.key, participant: "member-b@example.com" },
			},
			GROUP,
			"salt"
		);
		// Mentions are hashed like senders, so threads can match a mention to a sender without storing chat ids.
		expect(stored).toMatchObject({
			text: "agreed",
			quotedId: "msg-0",
			mentions: [memberB?.senderHash],
		});
	});
	it("ignores other chats, messages without text and the bot's own messages", () => {
		expect(
			toStoredMessage(
				{
					...base,
					key: { ...base.key, remoteJid: "other-test@example.com" },
				},
				GROUP,
				"salt"
			)
		).toBeNull();
		expect(
			toStoredMessage(
				{ ...base, message: { imageMessage: {} } },
				GROUP,
				"salt"
			)
		).toBeNull();
		expect(
			toStoredMessage(
				{ ...base, key: { ...base.key, fromMe: true } },
				GROUP,
				"salt"
			)
		).toBeNull();
	});
	it("hashes the same sender to the same value with the same salt only", () => {
		const first = toStoredMessage(base, GROUP, "salt")?.senderHash;
		expect(
			toStoredMessage(
				{ ...base, key: { ...base.key, id: "msg-2" } },
				GROUP,
				"salt"
			)?.senderHash
		).toBe(first);
		expect(toStoredMessage(base, GROUP, "other")?.senderHash).not.toBe(
			first
		);
	});
});
