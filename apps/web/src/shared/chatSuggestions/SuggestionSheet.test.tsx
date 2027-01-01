// @vitest-environment happy-dom
import { MemoryRouter, Route, createMemoryHistory } from "@solidjs/router";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, expect, test, vi } from "vitest";

afterEach(cleanup);

const calls: [string, unknown][] = [];
let hold: Promise<null> | undefined;
/** What the suggestion's own picture shows as, and the address an upload posts to. */
let ownPictureUrl: string | null = null;
const UPLOAD_URL = "https://upload.example/one-shot";

vi.mock("convex-solidjs", async () => {
	const { getFunctionName } = await import("convex/server");
	return {
		useQuery: (reference: Parameters<typeof getFunctionName>[0]) => ({
			data: (): unknown => {
				const name = getFunctionName(reference);
				if (name === "onboarding:whatsappInvite")
					return "https://example.com/invite";
				if (name === "chatSuggestions:pictureUrl") return ownPictureUrl;
				return [{ _id: "p1", firstName: "Ada", lastName: "Example" }];
			},
			error: () => {},
			isLoading: () => false,
		}),
		useMutation: (reference: Parameters<typeof getFunctionName>[0]) => ({
			mutateAsync: (args: unknown) => {
				const name = getFunctionName(reference);
				calls.push([name, args]);
				if (name === "events:generateEventPictureUploadUrl")
					return Promise.resolve(UPLOAD_URL);
				return hold ?? Promise.resolve(null);
			},
		}),
	};
});

import type { Doc } from "../../../convex/_generated/dataModel";
import {
	CONGRATS_TV_MS,
	OPINION_TV_MS,
} from "../../../convex/lib/chat/constants.ts";
import {
	cutForSlide,
	SLIDE_MESSAGE_CHARS,
} from "../../../convex/lib/chat/opinionDraft.ts";
import { chatMessages } from "../../../convex/lib/errors/chat.ts";
import { OpenLinkContext } from "../entity/openLink.tsx";
import { formatDate } from "../time.ts";

import type { SuggestionReview } from "./createSuggestionReview.ts";
import { SuggestionSheet } from "./SuggestionSheet.tsx";

afterEach(() => {
	hold = undefined;
	calls.length = 0;
	ownPictureUrl = null;
	vi.unstubAllGlobals();
});

/** A file the board picks, and a fetch that stores it under `storedId`. */
const photo = new File(["bytes"], "photo.png", { type: "image/png" });
function storeUploadsAs(storedId: string) {
	vi.stubGlobal(
		"fetch",
		vi.fn(() => Promise.resolve(Response.json({ storageId: storedId })))
	);
}
function chooseFile(label: string, file: File) {
	fireEvent.change(screen.getByLabelText(label), {
		target: { files: [file] },
	});
}

const cited = [
	{
		messageId: "m1",
		sentAt: Date.parse("2026-12-01T17:05:00Z"),
		senderName: "Ada Example",
		text: "Demo night on Thursday?\nAt the J floor",
	},
	{
		messageId: "m2",
		sentAt: Date.parse("2026-12-01T17:09:00Z"),
		senderName: "Grace Example",
		text: "We just closed our seed round! Ask: intros to logistics founders",
	},
];

function row(
	payload: unknown,
	kind: "event" | "congrats" | "opinion"
): Doc<"chatSuggestions"> {
	return {
		_id: "s1",
		_creationTime: 0,
		kind,
		status: "pending",
		payload,
		citedMessages: cited,
		confidence: 0.9,
		firstSeenAt: 0,
	} as unknown as Doc<"chatSuggestions">;
}

function eventRow(
	event: Record<string, unknown>,
	extra: Record<string, unknown> = {}
) {
	return {
		...row(
			{
				kind: "event",
				event: {
					name: "Demo night",
					eventKind: "new",
					dateAgreed: true,
					timeGuessed: false,
					atJfloorScore: 0.9,
					...event,
				},
			},
			"event"
		),
		...extra,
	};
}

const startsAtLocal = "2026-12-03T18:30:00+01:00[Europe/Zurich]";
const endsAtLocal = "2026-12-03T20:30:00+01:00[Europe/Zurich]";

/** A list of one: no arrows to use, and a decision closes the sheet. */
function closesWith(onOpenChange: (isOpen: boolean) => void): SuggestionReview {
	return {
		nav: {
			hasPrev: () => false,
			hasNext: () => false,
			onPrev: () => {},
			onNext: () => {},
		},
		startDeciding: () => (isDone) => {
			if (isDone) onOpenChange(false);
		},
	};
}

/** Where the sheet's links ask to go. */
const openLink = vi.fn();

function renderSheet(
	suggestion: Doc<"chatSuggestions">,
	onOpenChange = vi.fn<(isOpen: boolean) => void>()
) {
	const history = createMemoryHistory();
	render(() => (
		<MemoryRouter history={history}>
			<Route
				path="*"
				component={() => (
					<OpenLinkContext.Provider
						value={{ open: openLink, warm: vi.fn() }}
					>
						<SuggestionSheet
							open
							onOpenChange={onOpenChange}
							suggestion={suggestion}
							loading={false}
							review={closesWith(onOpenChange)}
						/>
					</OpenLinkContext.Provider>
				)}
			/>
		</MemoryRouter>
	));
	return onOpenChange;
}

test("an event shows its cited messages, a prefilled name and what to check", () => {
	renderSheet(
		eventRow({ dateAgreed: false, timeGuessed: true, startsAtLocal })
	);
	expect(screen.getByText("Ada Example")).toBeInTheDocument();
	expect(screen.getByText(/Demo night on Thursday\?/)).toBeInTheDocument();
	// 17:05Z is 18:05 in Zurich in winter.
	expect(screen.getByText(/18:05/)).toBeInTheDocument();
	expect(screen.getByRole("textbox", { name: /Name/ })).toHaveValue(
		"Demo night"
	);
	expect(screen.getByText("Check date")).toBeInTheDocument();
	expect(screen.getByText("Check time")).toBeInTheDocument();
});

test("an event with agreed date and time shows no badges", () => {
	renderSheet(eventRow({ startsAtLocal, endsAtLocal }));
	expect(screen.queryByText("Check date")).toBeNull();
	expect(screen.queryByText("Check time")).toBeNull();
});

test("approve waits for both times", () => {
	renderSheet(eventRow({ startsAtLocal }));
	expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
});

test("approving an event sends the edited fields and the location", async () => {
	const onOpenChange = renderSheet(
		eventRow({ startsAtLocal, endsAtLocal, place: "Rooftop" })
	);
	const approve = screen.getByRole("button", { name: "Approve" });
	expect(approve).toBeEnabled();
	expect(screen.getByRole("textbox", { name: /Location/ })).toHaveValue(
		"Rooftop"
	);
	fireEvent.input(screen.getByRole("textbox", { name: /Name/ }), {
		target: { value: "Demo night 2" },
	});
	fireEvent.click(approve);
	await waitFor(() => {
		expect(calls).toEqual([
			[
				"chatSuggestions:approveEvent",
				{
					id: "s1",
					name: "Demo night 2",
					startsAtLocal,
					endsAtLocal,
					location: "Rooftop",
					showOnTv: true,
				},
			],
		]);
	});
	await waitFor(() => {
		expect(onOpenChange).toHaveBeenCalledWith(false);
	});
});

test("congrats: a quote that is not in the chat is flagged, approve sends the fields", async () => {
	renderSheet(
		row(
			{
				kind: "congrats",
				congrats: {
					founderName: "Grace Example",
					quote: "closed our seed round",
					ask: "intros to logistics founders",
					milestoneType: "funding",
				},
			},
			"congrats"
		)
	);
	expect(screen.queryByText(TEXT_CHANGED)).toBeNull();
	fireEvent.input(screen.getByRole("textbox", { name: "Quote" }), {
		target: { value: "closed a seed round" },
	});
	expect(await screen.findByText(TEXT_CHANGED)).toBeInTheDocument();
	fireEvent.input(screen.getByRole("textbox", { name: "Quote" }), {
		target: { value: "closed our seed round" },
	});
	fireEvent.click(screen.getByRole("button", { name: "Approve" }));
	await waitFor(() => {
		expect(calls).toEqual([
			[
				"chatSuggestions:approve",
				{
					id: "s1",
					congrats: {
						founderName: "Grace Example",
						quote: "closed our seed round",
						ask: "intros to logistics founders",
					},
					showOnTv: true,
				},
			],
		]);
	});
});

test("congrats: an ask that is not in the chat is flagged and blocks approve", async () => {
	renderSheet(
		row(
			{
				kind: "congrats",
				congrats: {
					founderName: "Grace Example",
					quote: "closed our seed round",
					ask: "intros to logistics founders",
					milestoneType: "funding",
				},
			},
			"congrats"
		)
	);
	expect(screen.queryByText(TEXT_CHANGED)).toBeNull();
	fireEvent.input(screen.getByRole("textbox", { name: "Ask" }), {
		target: { value: "something nobody said" },
	});
	expect(await screen.findByText(TEXT_CHANGED)).toBeInTheDocument();
	expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
});

test("while a reject is saving, Reject loads and Approve is disabled", async () => {
	hold = new Promise<null>(() => {});
	renderSheet(
		row(
			{ kind: "opinion", opinion: { title: "Pricing for B2B pilots" } },
			"opinion"
		)
	);
	fireEvent.click(screen.getByRole("button", { name: "Reject" }));
	await waitFor(() => {
		expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
	});
	expect(screen.getByRole("button", { name: "Reject" })).toHaveAttribute(
		"aria-busy",
		"true"
	);
	expect(screen.getByRole("button", { name: "Approve" })).toHaveAttribute(
		"aria-description",
		"Another decision is saving"
	);
});

test("an opinion shows the whole thread and approves with its title", async () => {
	renderSheet(
		row(
			{ kind: "opinion", opinion: { title: "Pricing for B2B pilots" } },
			"opinion"
		)
	);
	expect(screen.getByText("Ada Example")).toBeInTheDocument();
	expect(screen.getByText("Grace Example")).toBeInTheDocument();
	fireEvent.input(
		screen.getByRole("textbox", { name: "Title on the slide" }),
		{ target: { value: "Pilot pricing" } }
	);
	fireEvent.click(screen.getByRole("button", { name: "Approve" }));
	await waitFor(() => {
		expect(calls).toEqual([
			[
				"chatSuggestions:approve",
				{
					id: "s1",
					opinion: {
						title: "Pilot pricing",
						messages: [
							{
								messageId: "m1",
								text: "Demo night on Thursday?\nAt the J floor",
							},
							{
								messageId: "m2",
								text: "We just closed our seed round! Ask: intros to logistics founders",
							},
						],
					},
				},
			],
		]);
	});
});

test.each([
	["change", "Change to an event"],
	["cancel", "Cancellation"],
])(
	"a %s suggestion offers Mark done, not Approve",
	async (eventKind, label) => {
		renderSheet(eventRow({ eventKind }));
		expect(screen.getByText(label)).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
		expect(screen.queryByText("Looks like:")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Mark done" }));
		await waitFor(() => {
			expect(calls).toEqual([["chatSuggestions:markDone", { id: "s1" }]]);
		});
	}
);

test("a matched event links to it", () => {
	renderSheet(eventRow({ eventKind: "change", matchedEventId: "event1" }));
	expect(screen.getByText("Looks like:")).toBeInTheDocument();
	expect(
		screen.getByRole("link", { name: "Open the event" })
	).toHaveAttribute("href", "/events?event=event1");
	fireEvent.click(screen.getByRole("link", { name: "Open the event" }));
	expect(openLink).toHaveBeenCalledWith("/events?event=event1");
});

test("reject rejects and closes the sheet", async () => {
	const onOpenChange = renderSheet(eventRow({ startsAtLocal, endsAtLocal }));
	fireEvent.click(screen.getByRole("button", { name: "Reject" }));
	await waitFor(() => {
		expect(calls).toEqual([["chatSuggestions:reject", { id: "s1" }]]);
	});
	await waitFor(() => {
		expect(onOpenChange).toHaveBeenCalledWith(false);
	});
});

function nameField() {
	return screen.getByRole("textbox", { name: /Name/ });
}

test("typed fields survive a refetch of the same suggestion and reset for another", async () => {
	const first = eventRow({ startsAtLocal, endsAtLocal });
	const [suggestion, setSuggestion] = createSignal(first);
	const history = createMemoryHistory();
	render(() => (
		<MemoryRouter history={history}>
			<Route
				path="*"
				component={() => (
					<SuggestionSheet
						open
						onOpenChange={() => {}}
						suggestion={suggestion()}
						loading={false}
						review={closesWith(() => {})}
					/>
				)}
			/>
		</MemoryRouter>
	));
	fireEvent.input(nameField(), { target: { value: "Edited" } });
	setSuggestion({ ...first, confidence: 0.5 });
	expect(nameField()).toHaveValue("Edited");
	setSuggestion({
		...eventRow({ name: "Other night", startsAtLocal, endsAtLocal }),
		_id: "s2" as never,
	});
	await waitFor(() => {
		expect(nameField()).toHaveValue("Other night");
	});
});

test("a patched row of the same id shows its new content and keeps typed fields", () => {
	const first = eventRow({ startsAtLocal, endsAtLocal });
	const [suggestion, setSuggestion] = createSignal(first);
	const history = createMemoryHistory();
	render(() => (
		<MemoryRouter history={history}>
			<Route
				path="*"
				component={() => (
					<SuggestionSheet
						open
						onOpenChange={() => {}}
						suggestion={suggestion()}
						loading={false}
						review={closesWith(() => {})}
					/>
				)}
			/>
		</MemoryRouter>
	));
	fireEvent.input(nameField(), { target: { value: "Edited" } });
	expect(screen.queryByText("Check date")).not.toBeInTheDocument();
	const patched = eventRow({
		dateAgreed: false,
		startsAtLocal,
		endsAtLocal,
	});
	setSuggestion({
		...patched,
		citedMessages: [
			{
				messageId: "m3",
				sentAt: Date.parse("2026-12-02T09:00:00Z"),
				senderName: "Linus Example",
				text: "Moved to Friday",
			},
		],
	});
	expect(screen.getByText("Linus Example")).toBeInTheDocument();
	expect(screen.getByText("Moved to Friday")).toBeInTheDocument();
	expect(screen.queryByText("Ada Example")).not.toBeInTheDocument();
	expect(screen.getByText("Check date")).toBeInTheDocument();
	expect(nameField()).toHaveValue("Edited");
});

test.each([
	["a new event", eventRow({ startsAtLocal, endsAtLocal })],
	["a change", eventRow({ eventKind: "change" })],
])(
	"%s whose row disappears (decided elsewhere) leaves the panel without throwing",
	(_label, row) => {
		const [suggestion, setSuggestion] = createSignal<
			Doc<"chatSuggestions"> | undefined
		>(row);
		const history = createMemoryHistory();
		render(() => (
			<MemoryRouter history={history}>
				<Route
					path="*"
					component={() => (
						<SuggestionSheet
							open
							onOpenChange={() => {}}
							suggestion={suggestion()}
							loading={false}
							review={closesWith(() => {})}
						/>
					)}
				/>
			</MemoryRouter>
		));
		expect(screen.getByText("Ada Example")).toBeInTheDocument();
		expect(() => {
			setSuggestion(undefined);
		}).not.toThrow();
		expect(screen.queryByText("Ada Example")).not.toBeInTheDocument();
	}
);

const longReply =
	"The first point is that the bookkeeping tool has to read our bank file without help. Then the second point is about payroll, which cost extra every month once we hired someone new, and nobody noticed for a while. The third point is German support, which the first tool never had.";

const opinionCited = [
	{
		messageId: "m1",
		sentAt: Date.parse("2026-12-14T10:12:00Z"),
		senderName: "Ada Example",
		text: "Our bookkeeping tool reads the bank file.",
	},
	{
		messageId: "m2",
		sentAt: Date.parse("2026-12-14T10:20:00Z"),
		senderName: "Grace Example",
		text: longReply,
	},
	{
		messageId: "m3",
		sentAt: Date.parse("2026-12-14T10:31:00Z"),
		senderName: "Bo Example",
		text: "Mine is a bit slow.",
		isDoubted: true,
	},
];

function opinionRow(
	citedMessages: unknown[] = opinionCited,
	status = "pending"
): Doc<"chatSuggestions"> {
	return {
		_id: "s1",
		_creationTime: 0,
		kind: "opinion",
		status,
		payload: {
			kind: "opinion",
			opinion: { title: "Which bookkeeping tool?" },
		},
		citedMessages,
		confidence: 0.9,
		firstSeenAt: 0,
	} as unknown as Doc<"chatSuggestions">;
}

/** A sheet whose suggestion the test can replace, as a bot update does. */
function renderLiveOpinion(initial: Doc<"chatSuggestions">) {
	const [suggestion, setSuggestion] = createSignal(initial);
	const history = createMemoryHistory();
	render(() => (
		<MemoryRouter history={history}>
			<Route
				path="*"
				component={() => (
					<SuggestionSheet
						open
						onOpenChange={vi.fn<(isOpen: boolean) => void>()}
						suggestion={suggestion()}
						loading={false}
						review={closesWith(() => {})}
					/>
				)}
			/>
		</MemoryRouter>
	));
	return setSuggestion;
}

function approvedPayload() {
	const approve = calls.find(([name]) => name === "chatSuggestions:approve");
	return (approve?.[1] as { opinion?: unknown } | undefined)?.opinion;
}

const removeAda = "Remove the message from Ada Example";
const removeGrace = "Remove the message from Grace Example";
const TOO_FEW = chatMessages.SuggestionTooFewReplies;
const TEXT_CHANGED = chatMessages.SuggestionTextChanged;

test("a doubted reply starts removed, and Restore keeps it", () => {
	renderSheet(opinionRow());
	expect(screen.getByText("2 of 3 kept")).toBeInTheDocument();
	expect(screen.getByRole("button", { name: "Restore" })).toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "Restore" }));
	expect(screen.getByText("3 of 3 kept")).toBeInTheDocument();
	expect(screen.queryByRole("button", { name: "Restore" })).toBeNull();
});

test("the cross removes a kept reply and it can be restored", () => {
	renderSheet(opinionRow());
	fireEvent.click(screen.getByRole("button", { name: removeAda }));
	expect(screen.getByText("1 of 3 kept")).toBeInTheDocument();
	expect(screen.getAllByRole("button", { name: "Restore" })).toHaveLength(2);
});

test("approve refuses with the reason when fewer than two replies are kept", () => {
	renderSheet(opinionRow());
	fireEvent.click(screen.getByRole("button", { name: removeAda }));
	const approve = screen.getByRole("button", { name: "Approve" });
	expect(approve).toBeDisabled();
	expect(approve).toHaveAttribute("aria-description", TOO_FEW);
});

test("approve sends exactly the kept ids and their cut texts", async () => {
	renderSheet(opinionRow());
	fireEvent.click(screen.getByRole("button", { name: "Restore" }));
	fireEvent.click(screen.getByRole("button", { name: "Approve" }));
	await waitFor(() => {
		expect(calls).toHaveLength(1);
	});
	expect(approvedPayload()).toEqual({
		title: "Which bookkeeping tool?",
		messages: [
			{
				messageId: "m1",
				text: "Our bookkeeping tool reads the bank file.",
			},
			{ messageId: "m2", text: cutForSlide(longReply) },
			{ messageId: "m3", text: "Mine is a bit slow." },
		],
	});
});

test("typing a title keeps the replies the board chose", () => {
	renderSheet(opinionRow());
	fireEvent.click(screen.getByRole("button", { name: removeAda }));
	fireEvent.input(
		screen.getByRole("textbox", { name: "Title on the slide" }),
		{ target: { value: "Pilot pricing" } }
	);
	expect(screen.getByText("1 of 3 kept")).toBeInTheDocument();
	expect(screen.getByRole("button", { name: "Approve" })).toHaveAttribute(
		"aria-description",
		TOO_FEW
	);
});

test("only a kept reply over the slide limit gets Edit", () => {
	renderSheet(opinionRow());
	expect(screen.getAllByRole("button", { name: "Edit" })).toHaveLength(1);
	fireEvent.click(screen.getByRole("button", { name: removeGrace }));
	expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
});

test("the part of a long reply the slide leaves out is shown in grey", () => {
	expect(longReply.length).toBeGreaterThan(SLIDE_MESSAGE_CHARS);
	renderSheet(opinionRow());
	const greyText = Array.from(document.querySelectorAll("i"))
		.map((element) => element.textContent)
		.join("");
	expect(greyText).toContain("the second point is about payroll");
	expect(greyText).not.toContain("The first point");
});

test("a changed word shows its message and blocks approve", () => {
	renderSheet(opinionRow());
	fireEvent.click(screen.getByRole("button", { name: "Edit" }));
	const area = screen.getByRole("textbox", {
		name: "Part shown on the slide",
	});
	fireEvent.input(area, {
		target: { value: cutForSlide(longReply).replace("bank", "salary") },
	});
	expect(screen.getByText(TEXT_CHANGED)).toBeInTheDocument();
	expect(screen.getByRole("button", { name: "Approve" })).toHaveAttribute(
		"aria-description",
		TEXT_CHANGED
	);
});

test("Done with a text that drops words goes back to the cut text", async () => {
	renderSheet(opinionRow());
	fireEvent.click(screen.getByRole("button", { name: "Edit" }));
	fireEvent.input(
		screen.getByRole("textbox", { name: "Part shown on the slide" }),
		{ target: { value: "Not a word from the chat." } }
	);
	fireEvent.click(screen.getByRole("button", { name: "Done" }));
	expect(
		screen.queryByRole("textbox", { name: "Part shown on the slide" })
	).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Approve" }));
	await waitFor(() => {
		expect(calls).toHaveLength(1);
	});
	expect(approvedPayload()).toEqual({
		title: "Which bookkeeping tool?",
		messages: [
			{
				messageId: "m1",
				text: "Our bookkeeping tool reads the bank file.",
			},
			{ messageId: "m2", text: cutForSlide(longReply) },
		],
	});
});

test("a bot update keeps the board's changes and adds its new reply kept", async () => {
	const setSuggestion = renderLiveOpinion(opinionRow());
	fireEvent.click(screen.getByRole("button", { name: removeAda }));
	setSuggestion(
		opinionRow([
			...opinionCited,
			{
				messageId: "m4",
				sentAt: Date.parse("2026-12-14T11:00:00Z"),
				senderName: "Dan Example",
				text: "We use ledgerly.example.",
			},
		])
	);
	expect(await screen.findByText("2 of 4 kept")).toBeInTheDocument();
	expect(screen.getAllByRole("button", { name: "Restore" })).toHaveLength(2);
	fireEvent.click(screen.getByRole("button", { name: "Approve" }));
	await waitFor(() => {
		expect(calls).toHaveLength(1);
	});
	expect(approvedPayload()).toMatchObject({
		messages: [{ messageId: "m2" }, { messageId: "m4" }],
	});
});

test("the slide preview is a sandboxed frame with no scripts", () => {
	renderSheet(opinionRow());
	const frame = screen.getByTitle("Slide preview");
	expect(frame.getAttribute("sandbox")).toBe("allow-same-origin");
	expect(frame.getAttribute("tabindex")).toBe("-1");
});

test("the slide preview follows the replies the board keeps", () => {
	renderSheet(opinionRow());
	const frame = screen.getByTitle("Slide preview");
	expect(frame.getAttribute("srcdoc")).toContain(
		"Our bookkeeping tool reads the bank file."
	);
	expect(frame.getAttribute("srcdoc")).not.toContain("Mine is a bit slow.");
	fireEvent.click(screen.getByRole("button", { name: removeAda }));
	expect(
		screen.getByTitle("Slide preview").getAttribute("srcdoc")
	).not.toContain("Our bookkeeping tool reads the bank file.");
});

test("the slide says until when it shows: four weeks ahead", () => {
	renderSheet(opinionRow());
	expect(
		screen.getByText(
			`On the TV until ${formatDate(Date.now() + OPINION_TV_MS)}.`
		)
	).toBeInTheDocument();
});

test("an approved opinion shows its stored replies, with no edit controls", () => {
	renderSheet(
		opinionRow(
			opinionCited.filter((message) => message.messageId !== "m3"),
			"approved"
		)
	);
	expect(
		screen.getByText("Our bookkeeping tool reads the bank file.")
	).toBeInTheDocument();
	expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
	expect(screen.queryByRole("button", { name: "Restore" })).toBeNull();
	expect(screen.queryByRole("button", { name: removeAda })).toBeNull();
});

const CONGRATS_TEXT = {
	founderName: "Grace Example",
	quote: "closed our seed round",
	ask: "intros to logistics founders",
	milestoneType: "funding",
};

function congratsRow(extra: Record<string, unknown> = {}) {
	return {
		...row({ kind: "congrats", congrats: CONGRATS_TEXT }, "congrats"),
		...extra,
	};
}

test("congrats: the slide shows the name, the quote, the ask and the link's code", () => {
	renderSheet(
		congratsRow({
			citedMessages: [
				{
					messageId: "m2",
					sentAt: Date.parse("2026-12-01T17:09:00Z"),
					senderName: "Grace Example",
					text: "We just closed our seed round! Ask: intros to logistics founders. Details at https://luma.com/sample-event.",
				},
			],
		})
	);
	const srcdoc = screen.getByTitle("Slide preview").getAttribute("srcdoc");
	expect(srcdoc).toContain("closed our seed round");
	expect(srcdoc).toContain("s ask</p>");
	expect(srcdoc).toContain("See it");
	expect(
		screen.getByText(/The code opens https:\/\/luma\.com\/sample-event$/)
	).toBeInTheDocument();
});

test("congrats: a message with no link has no code on the slide", () => {
	renderSheet(congratsRow());
	expect(
		screen.getByTitle("Slide preview").getAttribute("srcdoc")
	).not.toContain("See it");
});

test("congrats: the slide says until when it shows: two weeks ahead", () => {
	renderSheet(congratsRow());
	expect(
		screen.getByText(
			`On the TV until ${formatDate(Date.now() + CONGRATS_TV_MS)}.`
		)
	).toBeInTheDocument();
});

test("congrats: a photo the board adds is previewed at once and sent as the picture", async () => {
	storeUploadsAs("stored-1");
	const createObjectURL = vi.fn(() => "blob:preview-1");
	Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
	renderSheet(congratsRow());
	fireEvent.click(screen.getByRole("button", { name: "Add a photo" }));
	chooseFile("Photo file", photo);
	expect(createObjectURL).toHaveBeenCalledWith(photo);
	await waitFor(() => {
		expect(
			screen.getByTitle("Slide preview").getAttribute("srcdoc")
		).toContain("blob:preview-1");
	});
	await waitFor(() => {
		expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
	});
	fireEvent.click(screen.getByRole("button", { name: "Approve" }));
	await waitFor(() => {
		expect(calls).toContainEqual([
			"chatSuggestions:approve",
			expect.objectContaining({ id: "s1", pictureId: "stored-1" }),
		]);
	});
});

test("congrats: Approve waits for a photo that is still uploading", async () => {
	vi.stubGlobal(
		"fetch",
		vi.fn(() => new Promise(() => {}))
	);
	Object.assign(URL, {
		createObjectURL: vi.fn(() => "blob:slow"),
		revokeObjectURL: vi.fn(),
	});
	renderSheet(congratsRow());
	chooseFile("Photo file", photo);
	await waitFor(() => {
		expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
	});
});

test("congrats: a photo the board removes is not sent, and an own photo is", async () => {
	ownPictureUrl = "https://files.example/own.png";
	renderSheet(congratsRow({ pictureId: "own-photo" }));
	fireEvent.click(screen.getByRole("button", { name: "Approve" }));
	await waitFor(() => {
		expect(calls).toContainEqual([
			"chatSuggestions:approve",
			expect.objectContaining({ pictureId: "own-photo" }),
		]);
	});
	calls.length = 0;
	cleanup();
	ownPictureUrl = "https://files.example/own.png";
	renderSheet(congratsRow({ pictureId: "own-photo" }));
	fireEvent.click(screen.getByRole("button", { name: "Remove the photo" }));
	fireEvent.click(screen.getByRole("button", { name: "Approve" }));
	await waitFor(() => {
		expect(calls).toHaveLength(1);
	});
	expect(calls[0]?.[1]).not.toHaveProperty("pictureId");
});

test("a removed upload is discarded", async () => {
	storeUploadsAs("stored-1");
	Object.assign(URL, {
		createObjectURL: vi.fn(() => "blob:preview-2"),
		revokeObjectURL: vi.fn(),
	});
	renderSheet(congratsRow());
	fireEvent.click(screen.getByRole("button", { name: "Add a photo" }));
	chooseFile("Photo file", photo);
	await waitFor(() => {
		expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
	});
	fireEvent.click(screen.getByRole("button", { name: "Remove the photo" }));
	await waitFor(() => {
		expect(calls).toContainEqual([
			"events:discardEventPictureUpload",
			{ fileId: "stored-1" },
		]);
	});
});

test("leaving the sheet without an approval discards the board's upload", async () => {
	storeUploadsAs("stored-1");
	Object.assign(URL, {
		createObjectURL: vi.fn(() => "blob:preview-3"),
		revokeObjectURL: vi.fn(),
	});
	renderSheet(congratsRow());
	fireEvent.click(screen.getByRole("button", { name: "Add a photo" }));
	chooseFile("Photo file", photo);
	await waitFor(() => {
		expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
	});
	cleanup();
	expect(calls).toContainEqual([
		"events:discardEventPictureUpload",
		{ fileId: "stored-1" },
	]);
});

test("an approved upload is not discarded when the sheet closes", async () => {
	storeUploadsAs("stored-1");
	Object.assign(URL, {
		createObjectURL: vi.fn(() => "blob:preview-4"),
		revokeObjectURL: vi.fn(),
	});
	const onOpenChange = renderSheet(congratsRow());
	fireEvent.click(screen.getByRole("button", { name: "Add a photo" }));
	chooseFile("Photo file", photo);
	await waitFor(() => {
		expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
	});
	fireEvent.click(screen.getByRole("button", { name: "Approve" }));
	await waitFor(() => {
		expect(onOpenChange).toHaveBeenCalledWith(false);
	});
	cleanup();
	expect(
		calls.some(([name]) => name === "events:discardEventPictureUpload")
	).toBe(false);
});

/** Next month: the preview's state is "soon", not past. */
const soonStart = "2027-01-10T18:30:00+01:00[Europe/Zurich]";
const soonEnd = "2027-01-10T20:30:00+01:00[Europe/Zurich]";

test("event: Show on TV is on, and the preview is the event's slide", () => {
	renderSheet(eventRow({ startsAtLocal: soonStart, endsAtLocal: soonEnd }));
	expect(screen.getByRole("switch", { name: "Show on TV" })).toBeChecked();
	const srcdoc = screen.getByTitle("Slide preview").getAttribute("srcdoc");
	expect(srcdoc).toContain("Demo night");
	expect(srcdoc).toContain("Coming up at J floor");
	expect(
		screen.getByText("On the TV until the event is over.")
	).toBeInTheDocument();
});

test("event: switched off, there is no preview and the sheet says so", async () => {
	renderSheet(eventRow({ startsAtLocal: soonStart, endsAtLocal: soonEnd }));
	fireEvent.click(screen.getByRole("switch", { name: "Show on TV" }));
	await waitFor(() => {
		expect(screen.queryByTitle("Slide preview")).toBeNull();
	});
	expect(
		screen.getByText(
			"Not on the TV. You can switch it on later in the event."
		)
	).toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "Approve" }));
	await waitFor(() => {
		expect(calls).toEqual([
			[
				"chatSuggestions:approveEvent",
				expect.objectContaining({ showOnTv: false }),
			],
		]);
	});
});

test("event: while a date is missing there is no preview, only the reminder", () => {
	renderSheet(eventRow({ startsAtLocal }));
	expect(screen.queryByTitle("Slide preview")).toBeNull();
	expect(
		screen.getByText("Pick the date and times to see the slide.")
	).toBeInTheDocument();
});

test("event: a Luma event is badged From Luma", () => {
	renderSheet(eventRow({ startsAtLocal, endsAtLocal, foundOn: "Luma" }));
	expect(screen.getByText("From Luma")).toBeInTheDocument();
});

test.each([
	{ placeUnknown: true, badges: 1 },
	{ placeUnknown: undefined, badges: 0 },
])(
	"event: Check place shows $badges times when placeUnknown is $placeUnknown",
	({ placeUnknown, badges }) => {
		renderSheet(
			eventRow({
				startsAtLocal,
				endsAtLocal,
				foundOn: "Luma",
				...(placeUnknown && { placeUnknown }),
			})
		);
		expect(screen.queryAllByText("Check place")).toHaveLength(badges);
	}
);

test("event: a Luma event leaves the place out of the description", () => {
	renderSheet(
		eventRow({
			startsAtLocal,
			endsAtLocal,
			description: "Sample evening",
			place: "Rooftop",
			foundOn: "Luma",
		})
	);
	expect(screen.getByRole("textbox", { name: "Description" })).toHaveValue(
		"Sample evening"
	);
});

test("event: the location is seeded in its own Location input without mutating Description", () => {
	renderSheet(
		eventRow({
			startsAtLocal,
			endsAtLocal,
			description: "Sample evening",
			place: "Rooftop",
		})
	);
	expect(screen.getByRole("textbox", { name: "Description" })).toHaveValue(
		"Sample evening"
	);
	expect(screen.getByRole("textbox", { name: /Location/ })).toHaveValue(
		"Rooftop"
	);
	fireEvent.click(screen.getByRole("button", { name: "Use J floor" }));
	expect(screen.getByRole("textbox", { name: /Location/ })).toHaveValue("");
});

test("event: the link is seeded, sent, and a bad one blocks Approve with the check's message", async () => {
	renderSheet(
		eventRow({
			startsAtLocal,
			endsAtLocal,
			link: "https://luma.com/sample-event",
		})
	);
	const link = screen.getByRole("textbox", { name: "Sign-up link" });
	expect(link).toHaveValue("https://luma.com/sample-event");
	fireEvent.input(link, { target: { value: "mailto:host@example.com" } });
	expect(
		await screen.findByText("Links must use http or https.")
	).toBeInTheDocument();
	expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
	fireEvent.input(link, {
		target: { value: "https://luma.com/sample-event" },
	});
	fireEvent.click(screen.getByRole("button", { name: "Approve" }));
	await waitFor(() => {
		expect(calls).toEqual([
			[
				"chatSuggestions:approveEvent",
				expect.objectContaining({
					link: "https://luma.com/sample-event",
				}),
			],
		]);
	});
});

test("event: a blank link is not sent", async () => {
	renderSheet(eventRow({ startsAtLocal, endsAtLocal }));
	fireEvent.click(screen.getByRole("button", { name: "Approve" }));
	await waitFor(() => {
		expect(calls).toHaveLength(1);
	});
	expect(calls[0]?.[1]).not.toHaveProperty("link");
});

test("event: a row's own picture is sent, and Remove the picture drops it", async () => {
	ownPictureUrl = "https://files.example/event.png";
	renderSheet(
		eventRow({ startsAtLocal, endsAtLocal }, { pictureId: "own-event" })
	);
	fireEvent.click(screen.getByRole("button", { name: "Remove the picture" }));
	fireEvent.click(screen.getByRole("button", { name: "Approve" }));
	await waitFor(() => {
		expect(calls).toHaveLength(1);
	});
	expect(calls[0]?.[1]).not.toHaveProperty("pictureId");
});

test("closing asks before edits are thrown away, and not without edits", async () => {
	const onOpenChange = renderSheet(eventRow({ startsAtLocal, endsAtLocal }));
	fireEvent.input(nameField(), { target: { value: "Edited" } });
	fireEvent.click(screen.getByRole("button", { name: "Close" }));
	fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
	await waitFor(() => {
		expect(onOpenChange).toHaveBeenCalledWith(false);
	});
	cleanup();
	const onCleanClose = renderSheet(eventRow({ startsAtLocal, endsAtLocal }));
	fireEvent.click(screen.getByRole("button", { name: "Close" }));
	await waitFor(() => {
		expect(onCleanClose).toHaveBeenCalledWith(false);
	});
});

test("a reply removed and restored leaves no edits to ask about", async () => {
	const onOpenChange = renderSheet(opinionRow());
	fireEvent.click(screen.getByRole("button", { name: "Restore" }));
	const removes = screen.getAllByRole("button", {
		name: /^Remove the message/,
	});
	fireEvent.click(removes.at(-1)!);
	fireEvent.click(screen.getByRole("button", { name: "Close" }));
	await waitFor(() => {
		expect(onOpenChange).toHaveBeenCalledWith(false);
	});
});

/** The picture's remove button: rendered afresh when it stops loading, so looked up each time. */
function removePicture(): HTMLElement {
	return screen.getByRole("button", { name: /^Remove the/ });
}

/** Presses Close and says whether the sheet asked about edits first. */
async function asksOnClose(
	onOpenChange: ReturnType<typeof renderSheet>
): Promise<boolean> {
	fireEvent.click(screen.getByRole("button", { name: "Close" }));
	await waitFor(() => {
		const isAsking =
			screen.queryByRole("button", { name: "Discard" }) !== null;
		expect(isAsking || onOpenChange.mock.calls.length > 0).toBe(true);
	});
	return onOpenChange.mock.calls.length === 0;
}

test("an edited congrats asks before it closes", async () => {
	const onOpenChange = renderSheet(congratsRow());
	fireEvent.input(screen.getByRole("textbox", { name: "Ask" }), {
		target: { value: "Edited" },
	});
	expect(await asksOnClose(onOpenChange)).toBe(true);
});

test.each([
	["congrats", "Photo", () => congratsRow()],
	["event", "Picture", () => eventRow({ startsAtLocal, endsAtLocal })],
])(
	"a picture chosen for a %s asks before it closes; removed again, it does not",
	async (_kind, label, rowOf) => {
		storeUploadsAs("stored-1");
		Object.assign(URL, {
			createObjectURL: vi.fn(() => "blob:preview-5"),
			revokeObjectURL: vi.fn(),
		});
		const onKept = renderSheet(rowOf());
		chooseFile(`${label} file`, photo);
		expect(await asksOnClose(onKept)).toBe(true);
		cleanup();
		const onRemoved = renderSheet(rowOf());
		chooseFile(`${label} file`, photo);
		await waitFor(() => {
			expect(removePicture()).toBeEnabled();
		});
		fireEvent.click(removePicture());
		expect(await asksOnClose(onRemoved)).toBe(false);
	}
);

test("an approved event's upload is not discarded when the sheet closes", async () => {
	storeUploadsAs("stored-1");
	Object.assign(URL, {
		createObjectURL: vi.fn(() => "blob:preview-6"),
		revokeObjectURL: vi.fn(),
	});
	const onOpenChange = renderSheet(eventRow({ startsAtLocal, endsAtLocal }));
	chooseFile("Picture file", photo);
	await waitFor(() => {
		expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
	});
	fireEvent.click(screen.getByRole("button", { name: "Approve" }));
	await waitFor(() => {
		expect(onOpenChange).toHaveBeenCalledWith(false);
	});
	cleanup();
	expect(
		calls.some(([name]) => name === "events:discardEventPictureUpload")
	).toBe(false);
});

test("a form that takes another's place starts without edits", async () => {
	const setSuggestion = renderLiveOpinion(
		eventRow({ eventKind: "cancel", startsAtLocal, endsAtLocal })
	);
	setSuggestion(eventRow({ startsAtLocal, endsAtLocal }));
	expect(nameField()).toHaveValue("Demo night");
	fireEvent.click(screen.getByRole("button", { name: "Close" }));
	await new Promise((resolve) => {
		setTimeout(resolve, 20);
	});
	expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
});

test("an opinion someone else decided no longer asks about edits", async () => {
	const setSuggestion = renderLiveOpinion(opinionRow());
	fireEvent.click(screen.getByRole("button", { name: "Restore" }));
	setSuggestion({ ...opinionRow(), status: "approved" });
	fireEvent.click(screen.getByRole("button", { name: "Close" }));
	await new Promise((resolve) => {
		setTimeout(resolve, 20);
	});
	expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
});
