import { describe, expect, it } from "vitest";

import { pictureOf, toStoredMessage } from "./toStoredMessage.ts";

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

function storedFrom(linked: object) {
	const message = { extendedTextMessage: linked };
	return toStoredMessage({ ...base, message }, GROUP, "salt");
}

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
	it.each(["imageMessage", "videoMessage", "documentMessage"])(
		"reads the caption of a %s, with what it quotes",
		(kind) => {
			const poster = {
				caption: "Demo night on Friday",
				contextInfo: { stanzaId: "msg-0" },
			};
			expect(
				toStoredMessage(
					{ ...base, message: { [kind]: poster } },
					GROUP,
					"salt"
				)
			).toMatchObject({
				text: "Demo night on Friday",
				quotedId: "msg-0",
			});
			expect(
				toStoredMessage(
					{ ...base, message: { [kind]: {} } },
					GROUP,
					"salt"
				)
			).toBeNull();
		}
	);
	it("keeps what the link preview says apart from what the person wrote", () => {
		const text = "https://example.com/e/1";
		const preview = { title: "Demo night", description: "Friday, 18:30" };
		expect(storedFrom({ text, ...preview })).toMatchObject({
			text,
			preview: "Demo night\nFriday, 18:30",
		});
		expect(
			storedFrom({ text: `Demo night! ${text}`, title: "Demo night" })
		).toMatchObject({ preview: null });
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

/** A message whose picture part is the given fields. */
function image(fields: object) {
	return { ...base, message: { imageMessage: fields } };
}

describe("pictureOf", () => {
	it("is the image of a captioned picture", () => {
		expect(
			pictureOf(image({ caption: "Demo night", mimetype: "image/jpeg" }))
		).toMatchObject({
			mimetype: "image/jpeg",
		});
	});
	it("is null without a caption", () => {
		expect(pictureOf(image({ mimetype: "image/jpeg" }))).toBeNull();
	});
	it("is null for a video or a document", () => {
		expect(
			pictureOf({ ...base, message: { videoMessage: { caption: "x" } } })
		).toBeNull();
	});
	it("reads an image wrapped in an ephemeral message", () => {
		const wrapped = {
			...base,
			message: {
				ephemeralMessage: {
					message: {
						imageMessage: {
							caption: "Demo night",
							mimetype: "image/png",
						},
					},
				},
			},
		};
		expect(pictureOf(wrapped)).toMatchObject({ mimetype: "image/png" });
	});
});

describe("view-once image", () => {
	it("is a message with its caption, not a picture", () => {
		const stored = toStoredMessage(
			{
				key: {
					remoteJid: "group@example.com",
					id: "vo-1",
					participant: "member@example.com",
					fromMe: false,
				},
				pushName: "Ada Example",
				messageTimestamp: 1_790_000_000,
				message: {
					imageMessage: {
						caption: "Demo night",
						mimetype: "image/jpeg",
						viewOnce: true,
					},
				},
			},
			"group@example.com",
			"salt"
		);
		expect(stored?.text).toBe("Demo night");
		expect(
			pictureOf({
				key: { id: "vo-1" },
				message: {
					imageMessage: { caption: "Demo night", viewOnce: true },
				},
			})
		).toBeNull();
	});
});
