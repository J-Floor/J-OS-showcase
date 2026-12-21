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

vi.mock("convex-solidjs", async () => {
	const { getFunctionName } = await import("convex/server");
	return {
		useQuery: () => ({
			data: () => [{ _id: "p1", firstName: "Ada", lastName: "Example" }],
			error: () => {},
			isLoading: () => false,
		}),
		useMutation: (reference: Parameters<typeof getFunctionName>[0]) => ({
			mutateAsync: (args: unknown) => {
				calls.push([getFunctionName(reference), args]);
				return hold ?? Promise.resolve(null);
			},
		}),
	};
});

import type { Doc } from "../../../convex/_generated/dataModel";

import { SuggestionSheet } from "./SuggestionSheet.tsx";

afterEach(() => {
	hold = undefined;
	calls.length = 0;
});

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

function eventRow(event: Record<string, unknown>) {
	return row(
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
	);
}

const startsAtLocal = "2026-12-03T18:30:00+01:00[Europe/Zurich]";
const endsAtLocal = "2026-12-03T20:30:00+01:00[Europe/Zurich]";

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
					<SuggestionSheet
						open
						onOpenChange={onOpenChange}
						suggestion={suggestion}
						loading={false}
					/>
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

test("approving an event sends the edited fields and the place", async () => {
	const onOpenChange = renderSheet(
		eventRow({ startsAtLocal, endsAtLocal, place: "Rooftop" })
	);
	const approve = screen.getByRole("button", { name: "Approve" });
	expect(approve).toBeEnabled();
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
					description: "Place: Rooftop",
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
	expect(screen.queryByText(/Not verbatim/)).toBeNull();
	fireEvent.input(screen.getByRole("textbox", { name: "Quote" }), {
		target: { value: "closed a seed round" },
	});
	expect(
		await screen.findByText(
			"Not verbatim: this text is not in the message."
		)
	).toBeInTheDocument();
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
				},
			],
		]);
	});
});

test("congrats: an ask that is not in the chat is flagged but does not block approve", async () => {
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
	expect(screen.queryByText(/Not verbatim/)).toBeNull();
	fireEvent.input(screen.getByRole("textbox", { name: "Ask" }), {
		target: { value: "something nobody said" },
	});
	expect(
		await screen.findByText(
			"Not verbatim: this text is not in the message."
		)
	).toBeInTheDocument();
	expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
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
	fireEvent.input(screen.getByRole("textbox", { name: "Title" }), {
		target: { value: "Pilot pricing" },
	});
	fireEvent.click(screen.getByRole("button", { name: "Approve" }));
	await waitFor(() => {
		expect(calls).toEqual([
			[
				"chatSuggestions:approve",
				{ id: "s1", opinion: { title: "Pilot pricing" } },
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
