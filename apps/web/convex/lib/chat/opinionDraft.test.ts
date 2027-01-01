import { describe, expect, it } from "vitest";

import { utcFromLocal } from "../time.ts";

import {
	cutForSlide,
	type DraftSource,
	keptMessages,
	keptRanges,
	type OpinionChoice,
	quotedRanges,
	opinionDraft,
	SLIDE_MESSAGE_CHARS,
	SLIDE_MESSAGES_MAX,
} from "./opinionDraft.ts";

const SENT = utcFromLocal("2026-12-14T10:12:00+01:00[Europe/Zurich]");
const TITLE = "Which bookkeeping tool for a small company?";

function source(
	messageId: string,
	text: string,
	extra: Partial<DraftSource> = {}
): DraftSource {
	return {
		messageId,
		sentAt: SENT,
		text,
		senderName: "Ada Example",
		...extra,
	};
}

/** Forty four-letter words: 199 characters, which lay out as 4 lines large, 4 medium, 3 small. */
const FORTY_WORDS = Array.from({ length: 40 }, () => "abcd").join(" ");

describe("cutForSlide", () => {
	it("keeps a message of exactly 200 characters whole", () => {
		const text = "a".repeat(SLIDE_MESSAGE_CHARS);
		expect(cutForSlide(text)).toBe(text);
	});

	it("cuts at the last full sentence that ends past 80 characters", () => {
		const sentence = `${"x".repeat(90)}. `;
		const text = `${sentence}${"word ".repeat(40)}`;
		expect(cutForSlide(text)).toBe(`${"x".repeat(90)}.\u00a0…`);
	});

	it("cuts at a word when no sentence ends late enough", () => {
		const text = "word ".repeat(60);
		expect(cutForSlide(text)).toBe(`${"word ".repeat(39)}word\u00a0…`);
	});

	it("cuts at 200 characters when there is no space to cut at", () => {
		expect(cutForSlide("x".repeat(300))).toBe(`${"x".repeat(200)}\u00a0…`);
	});
});

it("never cuts an emoji in half", () => {
	expect(cutForSlide(`x${"🎉".repeat(150)}`)).toBe(
		`x${"🎉".repeat(99)}\u00a0…`
	);
});

describe("keptRanges", () => {
	const SOURCE = "Alpha beta gamma delta epsilon.";

	it("returns the ranges of the parts, in order", () => {
		expect(keptRanges(SOURCE, "Alpha … delta epsilon.")).toEqual([
			[0, 5],
			[17, 31],
		]);
	});

	it("trims the parts, so a no-break space around the cut still matches", () => {
		expect(keptRanges(SOURCE, "Alpha beta\u00a0…")).toEqual([[0, 10]]);
	});

	it("refuses parts out of order", () => {
		expect(keptRanges(SOURCE, "delta … Alpha")).toBeNull();
	});

	it("refuses a changed word", () => {
		expect(keptRanges(SOURCE, "Alpha … delta epsilom.")).toBeNull();
	});

	it.each([
		["beta gamma delta epsilon.", "the start"],
		["Alpha beta gamma", "the end"],
	])("refuses %j: %s is left out without a cut mark", (cut) => {
		expect(keptRanges(SOURCE, cut)).toBeNull();
	});

	it("takes the middle of a message between two cut marks", () => {
		expect(keptRanges(SOURCE, "… gamma delta …")).toEqual([[11, 22]]);
	});

	it("takes whole words only, wherever the first match stands", () => {
		expect(keptRanges("I cannot say.", "… can …")).toBeNull();
		expect(keptRanges("I cannot, you can say.", "… can say.")).toEqual([
			[14, 22],
		]);
	});

	it("refuses a choice with no words left, only the cut mark", () => {
		expect(keptRanges(SOURCE, "…")).toBeNull();
		expect(keptRanges(SOURCE, "  …  ")).toBeNull();
	});
});

describe("a cut near what the slide hides", () => {
	it.each([
		["ask @Ada\u00a0Example today", "… Example today"],
		["see example.com/in/ada or so", "… in/ada or so"],
		["mail ada@example.com today", "mail ada …"],
		["call +00 00 000 00 00 today", "… 000 00 00 today"],
	])("refuses a cut inside it: %j as %j", (text, cut) => {
		expect(keptRanges(text, cut)).toBeNull();
	});

	it.each([
		"@Ada… what do you think?",
		"What do you think @Ada\u00a0Example…",
		"Look at https://example.com/x… great stuff",
		"ask ada@example.com… soon",
	])("takes the whole message when the sender wrote the …: %j", (text) => {
		expect(keptRanges(text, text)).not.toBeNull();
	});

	it("takes a cut right after a mention the sender ended with …", () => {
		expect(
			keptRanges(
				"ask @Ada\u00a0Example… and then",
				"ask @Ada\u00a0Example …"
			)
		).toEqual([[0, 16]]);
	});

	it("takes a cut before a message that ends with a mention and …", () => {
		expect(
			keptRanges("This works. Ask @Ada\u00a0Example…", "This works. …")
		).toEqual([[0, 11]]);
	});

	it("keeps a link that fills the start of a long message", () => {
		const link = `https://example.com/${"q".repeat(220)}`;
		const text = `${link} is what we use`;
		const cut = cutForSlide(text);
		expect(cut).toBe(`${link}\u00a0…`);
		expect(keptRanges(text, cut)).not.toBeNull();
	});

	it("takes a cut right after it", () => {
		expect(
			keptRanges(
				"see example.com/in/ada. Bye",
				"see example.com/in/ada …"
			)
		).toEqual([[0, 22]]);
	});

	it("cuts a long message before a phone number, not in it", () => {
		const start = `${"word ".repeat(37)}call`;
		const text = `${start} +00 00 000 00 00 ${"word ".repeat(9)}`;
		expect(cutForSlide(text)).toBe(`${start}\u00a0…`);
	});
});

describe("opinionDraft", () => {
	it("starts a doubted message removed", () => {
		const draft = opinionDraft(
			[
				source("a", "Good reply."),
				source("b", "Doubted reply.", { isDoubted: true }),
				source("c", "Another good reply."),
			],
			TITLE
		);
		expect(draft.map((item) => [item.messageId, item.isKept])).toEqual([
			["a", true],
			["b", false],
			["c", true],
		]);
	});

	it("keeps at most the first 8 messages that are not doubted", () => {
		const cited = Array.from({ length: 10 }, (_value, index) =>
			source(`m${index}`, `Reply ${index}.`)
		);
		const kept = opinionDraft(cited, TITLE).filter((item) => item.isKept);
		expect(kept.map((item) => item.messageId)).toEqual(
			Array.from(
				{ length: SLIDE_MESSAGES_MAX },
				(_value, index) => `m${index}`
			)
		);
	});

	it("does not count a doubted message against the 8", () => {
		const cited = [
			source("doubt", "Doubted.", { isDoubted: true }),
			...Array.from({ length: 8 }, (_value, index) =>
				source(`m${index}`, `Reply ${index}.`)
			),
		];
		const draft = opinionDraft(cited, TITLE);
		expect(draft.filter((item) => item.isKept)).toHaveLength(
			SLIDE_MESSAGES_MAX
		);
		expect(draft[0]?.isKept).toBe(false);
	});

	it("starts a message without words removed", () => {
		const draft = opinionDraft(
			[source("a", "🎉"), source("b", "Yes!")],
			TITLE
		);
		expect(draft.map((item) => item.isKept)).toEqual([false, true]);
	});

	it("keeps only what fits, so the draft can be approved as it is", () => {
		const cited = Array.from({ length: 6 }, (_value, index) =>
			source(`m${index}`, FORTY_WORDS)
		);
		const kept = opinionDraft(cited, TITLE).filter((item) => item.isKept);
		expect(kept).toHaveLength(4);
		expect(
			keptMessages(cited, { title: TITLE, messages: kept }).isOk()
		).toBe(true);
	});

	it("offers each message cut for the slide", () => {
		const draft = opinionDraft([source("a", "word ".repeat(60))], TITLE);
		expect(draft[0]?.text).toBe(cutForSlide("word ".repeat(60)));
	});
});

function choice(
	messages: { messageId: string; text: string }[],
	title = TITLE
): OpinionChoice {
	return { title, messages };
}

describe("keptMessages", () => {
	it("leaves out a chosen message without words", () => {
		const cited = [
			source("a", "One."),
			source("b", "🎉"),
			source("c", "Two."),
		];
		const kept = keptMessages(
			cited,
			choice(cited.map(({ messageId, text }) => ({ messageId, text })))
		);
		expect(kept._unsafeUnwrap().map((item) => item.messageId)).toEqual([
			"a",
			"c",
		]);
	});

	const FIRST = source("a", "Alpha beta gamma delta epsilon.");
	const SECOND = source("b", "Second reply here.");

	it("returns the kept messages in chat order, with the chosen text", () => {
		const result = keptMessages([FIRST, SECOND], {
			title: TITLE,
			messages: [
				{ messageId: "b", text: SECOND.text },
				{ messageId: "a", text: "Alpha … delta epsilon." },
			],
		});
		expect(result.isOk()).toBe(true);
		expect(
			result._unsafeUnwrap().map((item) => [item.messageId, item.text])
		).toEqual([
			["a", "Alpha … delta epsilon."],
			["b", SECOND.text],
		]);
	});

	it("refuses a message id that is not cited", () => {
		const result = keptMessages(
			[FIRST, SECOND],
			choice([
				{ messageId: "zzz", text: "Alpha." },
				{ messageId: "b", text: SECOND.text },
			])
		);
		expect(result._unsafeUnwrapErr()).toEqual({
			type: "SuggestionTextChanged",
		});
	});

	it("refuses a message id named twice", () => {
		const result = keptMessages(
			[FIRST, SECOND],
			choice([
				{ messageId: "a", text: FIRST.text },
				{ messageId: "a", text: FIRST.text },
				{ messageId: "b", text: SECOND.text },
			])
		);
		expect(result._unsafeUnwrapErr()).toEqual({
			type: "SuggestionTextChanged",
		});
	});

	it("refuses a changed word", () => {
		const result = keptMessages(
			[FIRST, SECOND],
			choice([
				{ messageId: "a", text: "Alpha gamma." },
				{ messageId: "b", text: SECOND.text },
			])
		);
		expect(result._unsafeUnwrapErr()).toEqual({
			type: "SuggestionTextChanged",
		});
	});

	it.each(["", "  ", "🎉"])("refuses the title %j", (title) => {
		const result = keptMessages(
			[FIRST, SECOND],
			choice(
				[
					{ messageId: "a", text: FIRST.text },
					{ messageId: "b", text: SECOND.text },
				],
				title
			)
		);
		expect(result._unsafeUnwrapErr()).toEqual({
			type: "SuggestionTitleMissing",
		});
	});

	it("refuses fewer than two messages", () => {
		const result = keptMessages(
			[FIRST, SECOND],
			choice([{ messageId: "a", text: FIRST.text }])
		);
		expect(result._unsafeUnwrapErr()).toEqual({
			type: "SuggestionTooFewReplies",
		});
	});

	it("refuses more than eight messages, even when they fit", () => {
		const cited = Array.from(
			{ length: SLIDE_MESSAGES_MAX + 1 },
			(_value, index) => source(`m${index}`, `Reply ${index}.`)
		);
		const result = keptMessages(
			cited,
			choice(
				cited.map((item) => ({
					messageId: item.messageId,
					text: item.text,
				}))
			)
		);
		expect(result._unsafeUnwrapErr()).toEqual({
			type: "SuggestionSlideTooLong",
		});
	});

	it("refuses a thread that does not fit the slide", () => {
		const cited = Array.from({ length: 5 }, (_value, index) =>
			source(`m${index}`, FORTY_WORDS)
		);
		const result = keptMessages(
			cited,
			choice(
				cited.map((item) => ({
					messageId: item.messageId,
					text: item.text,
				}))
			)
		);
		expect(result._unsafeUnwrapErr()).toEqual({
			type: "SuggestionSlideTooLong",
		});
	});

	it("checks the text before the count", () => {
		const result = keptMessages(
			[FIRST, SECOND],
			choice([{ messageId: "a", text: "Changed." }])
		);
		expect(result._unsafeUnwrapErr()).toEqual({
			type: "SuggestionTextChanged",
		});
	});

	it("allows a single kept message when minMessages is 1 (reclassified opinion)", () => {
		const result = keptMessages(
			[FIRST],
			choice([{ messageId: "a", text: FIRST.text }]),
			{ minMessages: 1 }
		);
		expect(result.isOk()).toBe(true);
		expect(result._unsafeUnwrap()).toHaveLength(1);
	});
});

describe("quotedRanges", () => {
	const SOURCE = "Alpha beta gamma delta epsilon.";

	it("finds the parts between … in order, as whole words", () => {
		expect(quotedRanges(SOURCE, "Alpha … delta epsilon.")).toEqual([
			[0, 5],
			[17, 31],
		]);
	});

	it("does not need a … at either end, so a quote from the middle is found", () => {
		// keptRanges refuses this: the words before "gamma" are left out without a "…".
		expect(quotedRanges(SOURCE, "gamma delta")).toEqual([[11, 22]]);
	});

	it("finds a whole quote that a cut would refuse at an end", () => {
		expect(quotedRanges("I cannot say.", "cannot")).toEqual([[2, 8]]);
	});

	it("is null when a part is not in the text, or is out of order", () => {
		expect(quotedRanges(SOURCE, "delta … Alpha")).toBeNull();
		expect(quotedRanges(SOURCE, "Alpha … delta epsilom.")).toBeNull();
	});

	it("does not find a part inside a longer word", () => {
		expect(quotedRanges("cannot", "can")).toBeNull();
	});

	it("is null when no words are left, a quote of only … or blanks", () => {
		expect(quotedRanges(SOURCE, "…")).toBeNull();
		expect(quotedRanges(SOURCE, "  …  ")).toBeNull();
		expect(quotedRanges(SOURCE, "")).toBeNull();
	});

	it("is the search keptRanges runs before its own rules", () => {
		expect(keptRanges(SOURCE, "gamma delta")).toBeNull();
		expect(quotedRanges(SOURCE, "gamma delta")).not.toBeNull();
	});
});
