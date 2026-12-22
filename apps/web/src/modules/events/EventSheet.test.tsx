// @vitest-environment happy-dom
import {
	Accordion,
	MORPH_OF,
	Sheet,
	ShortcutPeekProvider,
} from "@j-os/design-system";
import { MemoryRouter, Route, createMemoryHistory } from "@solidjs/router";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@solidjs/testing-library";
import { ConvexError } from "convex/values";
import { createSignal, type JSX } from "solid-js";
import { afterEach, expect, test, vi } from "vitest";

afterEach(cleanup);

// Typed via generics to accept one arg (not `()`) so `mutateAsync.mock.calls[0][0]`
// below indexes a non-empty tuple — `vi.fn(() => ...)` infers `Parameters` as `[]`,
// which fails to typecheck at that index. Generics avoid an unused named param
// (this repo's lint has no underscore-arg ignore, so `--max-warnings 0` rejects one).
const mutateAsync = vi.fn<(args: unknown) => Promise<string>>(() =>
	Promise.resolve("event2")
);
const attendees = [
	{
		personId: "p1",
		name: "Ada Lovelace",
		email: "ada@example.com",
		confirmedAt: Date.parse("2026-10-01T19:00:00Z"),
	},
];

let attendeesData: typeof attendees | undefined = attendees;
/** Queries the server would refuse the viewer: like convex-solidjs, `data()`
 *  throws the refusal, so a sheet that reads one crashes. */
let refusedQueries: string[] = [];

vi.mock("../../shared/log/LogView.tsx", () => ({
	LogView: (props: { source: unknown }) => (
		<output data-testid="log-view">{JSON.stringify(props.source)}</output>
	),
}));

vi.mock("convex-solidjs", async () => {
	const { getFunctionName } = await import("convex/server");
	return {
		useQuery: (
			reference: Parameters<typeof getFunctionName>[0],
			_args: unknown,
			options?: () => { enabled?: boolean }
		) => ({
			data: () => {
				const isEnabled = options?.().enabled !== false;
				if (
					isEnabled &&
					refusedQueries.includes(getFunctionName(reference))
				)
					throw new Error("Not allowed");
				return isEnabled ? attendeesData : undefined;
			},
			error: () => {},
			isLoading: () => false,
		}),
		useMutation: () => ({ mutateAsync }),
	};
});

import type { Doc } from "../../../convex/_generated/dataModel";
import { utcFromLocal } from "../../../convex/lib/time.ts";
import { askToDiscard } from "../../../test-stubs/askToDiscard.ts";
import {
	sheetKeys,
	sheetSkeleton,
	tableRowKeys,
} from "../../../test-stubs/morphKeys.tsx";
import { AbilityProvider, type Role } from "../../lib/ability.tsx";
import { ConfirmProvider } from "../../shared/confirm.tsx";
import { ShortcutPeekButton } from "../../shared/ShortcutPeekButton.tsx";
import { OpenLinkProvider } from "../../shell/entity/OpenLinkProvider.tsx";

import { eventColumns } from "./eventColumns.tsx";
import { EventDetailsItem } from "./EventDetails.tsx";
import { eventRows } from "./eventRows.ts";
import { EventSheet } from "./EventSheet.tsx";
import { editBase } from "./EventTimeRange.tsx";

// 2026-10-01 is CEST (Europe/Zurich, UTC+02:00): 18:00Z/20:00Z above are
// 20:00/22:00 local. The `*Local` fields are fixed IXDTF literals (not
// derived via the util under test) so the seeding test below is not
// tautological.
const event = {
	_id: "event1",
	_creationTime: 0,
	name: "Open House",
	startsAt: Date.parse("2026-10-01T18:00:00Z"),
	endsAt: Date.parse("2026-10-01T20:00:00Z"),
	startsAtLocal: "2026-10-01T20:00:00+02:00[Europe/Zurich]",
	endsAtLocal: "2026-10-01T22:00:00+02:00[Europe/Zurich]",
	createdBy: "person1",
	createdAt: Date.parse("2026-09-01T00:00:00Z"),
} as never;

afterEach(() => {
	refusedQueries = [];
	attendeesData = attendees;
	mutateAsync.mockClear();
});

/** `tree` on the Events page, in a router: an attendee in the sheet opens
 *  as a peek, through the URL. */
function renderAtEvents(tree: () => JSX.Element) {
	const history = createMemoryHistory();
	history.set({
		value: "/events?event=event1",
		scroll: false,
		replace: true,
	});
	const rendered = render(() => (
		<MemoryRouter history={history}>
			<Route path="*" component={tree} />
		</MemoryRouter>
	));
	return { ...rendered, history };
}

function renderSheet(role: Role, props: Record<string, unknown>) {
	return renderAtEvents(() => (
		<ConfirmProvider>
			<AbilityProvider role={role}>
				<OpenLinkProvider>
					<EventSheet open onOpenChange={() => {}} {...props} />
				</OpenLinkProvider>
			</AbilityProvider>
		</ConfirmProvider>
	));
}

afterEach(() => {
	mutateAsync.mockImplementation(() => Promise.resolve("event2"));
	vi.unstubAllGlobals();
});

test("detail (board): shows name, attendees and delete, with no visitor QR or link", () => {
	renderSheet("board", { event });
	expect(screen.getAllByText("Open House").length).toBeGreaterThan(0);
	expect(screen.queryByRole("button", { name: /Download QR/ })).toBeNull();
	expect(screen.queryByRole("button", { name: /Copy link/ })).toBeNull();
	expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
	expect(
		screen.getByRole("button", { name: /Delete event/ })
	).toBeInTheDocument();
});

test("detail (board): an attendee opens their person's peek over the event", async () => {
	const { history } = renderSheet("board", { event });
	fireEvent.click(screen.getByRole("button", { name: /Ada Lovelace/ }));
	await waitFor(() => {
		expect(history.get()).toContain("open=person%3Ap1");
	});
	expect(history.get()).toContain("event=event1");
});

test("detail (board): an attendee's row morphs as the person", () => {
	renderSheet("board", { event });
	expect(
		screen
			.getByRole("button", { name: /Ada Lovelace/ })
			.closest(`[${MORPH_OF}]`)
	).toHaveAttribute(MORPH_OF, "p1");
});

test("detail (member): name only — no QR, attendees, delete or edit", () => {
	renderSheet("member", { event });
	expect(screen.getAllByText("Open House").length).toBeGreaterThan(0);
	expect(screen.queryByRole("button", { name: /Download QR/ })).toBeNull();
	expect(screen.queryByText("Ada Lovelace")).toBeNull();
	expect(screen.queryByRole("button", { name: /Delete event/ })).toBeNull();
	expect(screen.queryByRole("button", { name: /Unlock to edit/ })).toBeNull();
});

test("detail (member): shows the picture row, never the board-only TV section or queries", () => {
	refusedQueries = ["events:listEventAttendees"];
	renderSheet("member", { event });
	expect(screen.getByText("Picture")).toBeInTheDocument();
	expect(screen.queryByRole("button", { name: "TV" })).toBeNull();
});

test("detail (board): shows the TV section", () => {
	renderSheet("board", { event });
	expect(screen.getByRole("button", { name: "TV" })).toBeInTheDocument();
});

test("detail (board): the link row is editable and saves a link", async () => {
	renderSheet("board", { event });
	fireEvent.click(screen.getByRole("button", { name: /Unlock to edit/ }));
	const field = await waitFor(() =>
		screen.getByRole("textbox", { name: "Link" })
	);
	fireEvent.input(field, { target: { value: "https://example.com/e" } });
	fireEvent.blur(field);
	await waitFor(() => {
		expect(mutateAsync).toHaveBeenCalledWith({
			eventId: "event1",
			link: "https://example.com/e",
		});
	});
});

test("detail (member): no link row", () => {
	renderSheet("member", {
		event: {
			...(event as Record<string, unknown>),
			link: "https://example.com/e",
		},
	});
	expect(screen.queryByText("Link")).toBeNull();
	expect(screen.queryByText("https://example.com/e")).toBeNull();
});

test("Delete waits for confirmation, then calls deleteEvent", async () => {
	const onOpenChange = vi.fn();
	renderSheet("board", { event, onOpenChange });
	fireEvent.click(screen.getByRole("button", { name: /Delete event/ }));
	await screen.findByText("Delete event?");
	expect(mutateAsync).not.toHaveBeenCalled();
	const footer = screen.getByRole("button", {
		name: /Cancel/,
		hidden: true,
	}).parentElement!;
	fireEvent.click(
		within(footer).getByRole("button", { name: /Delete/, hidden: true })
	);
	await waitFor(() => {
		expect(mutateAsync).toHaveBeenCalledWith({ eventId: "event1" });
	});
	await waitFor(() => {
		expect(onOpenChange).toHaveBeenCalledWith(false);
	});
});

test("edit toggle reveals the name field; committing it calls updateEvent", async () => {
	renderSheet("board", { event });
	fireEvent.click(screen.getByRole("button", { name: /Unlock to edit/ }));
	const field = await waitFor(() =>
		screen.getByRole("textbox", { name: "Name" })
	);
	// EditableText commits on blur when the value changed.
	fireEvent.input(field, { target: { value: "Renamed Night" } });
	fireEvent.blur(field);
	await waitFor(() => {
		expect(mutateAsync).toHaveBeenCalledWith({
			eventId: "event1",
			name: "Renamed Night",
		});
	});
});

test("create mode (board): shows the name field and Create button", () => {
	renderSheet("board", {});
	expect(screen.getByLabelText("Name")).toBeInTheDocument();
	expect(screen.getByRole("button", { name: /^Create/ })).toBeInTheDocument();
});

// --- tri-state: create / loading / loaded --------------------------------

test("loading: shows the skeleton (shaped like the loaded fields), not the create form or the 'New event' title", () => {
	renderSheet("board", { loading: true });
	expect(screen.queryByText("New event")).toBeNull();
	expect(screen.queryByLabelText("Name")).toBeNull();
	expect(screen.queryByRole("button", { name: /^Create/ })).toBeNull();
	expect(sheetSkeleton()).toBeInTheDocument();
	expect(screen.getByText("Starts")).toBeInTheDocument();
});

test("loading with an event also set (stale-during-refetch) still shows the skeleton, not the name", () => {
	renderSheet("board", { event, loading: true });
	expect(screen.queryByText("Open House")).toBeNull();
});

test("no event, not loading: shows the create form and 'New event' title", () => {
	renderSheet("board", {});
	expect(screen.getByText("New event")).toBeInTheDocument();
});

test("create mode: shows the Zurich hint under the time pickers", () => {
	renderSheet("board", {});
	expect(screen.getByText(/Times are Europe\/Zurich/)).toBeInTheDocument();
});

// --- start/end time pickers ---------------------------------------------

/**
 * Pastes an ISO `YYYY-MM-DD` string into a DatePicker's segmented input. The
 * zag date-input machine's paste handler (`SEGMENT.PASTE`) parses the whole
 * clipboard string with `@internationalized/date`'s `parseDate` and replaces
 * the entire date value in one shot — which segment receives focus doesn't
 * matter, so this focuses the first editable (non-separator) segment.
 */
function pasteIntoDateField(root: HTMLElement, iso: string): void {
	const seg = root.querySelector<HTMLElement>(
		'[data-part="segment"][data-editable]'
	);
	if (!seg) throw new Error("no editable segment found in date field");
	seg.focus();
	fireEvent.paste(seg, {
		clipboardData: { getData: () => iso } as unknown as DataTransfer,
	});
}

/**
 * Finds a labelled DatePicker (label is a sibling of its field root, as
 * rendered by the create form) and pastes an ISO date into it, then waits
 * for the zag machine's reconciliation to land — firing two of these back to
 * back with no settling point in between (the segment focus/blur transitions
 * each field's machine goes through) has been observed to drop the first
 * field's update.
 */
async function pasteDate(labelText: string, iso: string): Promise<void> {
	const label = screen.getByText(labelText, {
		ignore: "script, style, [data-hidden]",
	});
	const root = label.parentElement;
	if (!root) throw new Error(`no field root for "${labelText}"`);
	pasteIntoDateField(root, iso);
	await waitFor(() => {
		const hidden = root.querySelector<HTMLInputElement>(
			'[data-part="hidden-input"]'
		);
		expect(hidden?.value).toBeTruthy();
	});
}

/** The `PropertyRow` value cell for a given label, scoped so a query for a
 * segment type (e.g. `[data-type="minute"]`) only matches within that row. */
function propertyRowValue(labelText: string): HTMLElement {
	const label = screen.getByText(labelText, {
		ignore: "script, style, [data-hidden]",
	});
	const key = label.parentElement;
	const row = key?.parentElement;
	const value = row?.children[1] as HTMLElement | undefined;
	if (!value) throw new Error(`no value cell for "${labelText}"`);
	return value;
}

function adjustSegment(
	element: HTMLElement,
	key: "ArrowUp" | "ArrowDown" = "ArrowUp"
): void {
	element.focus();
	fireEvent.keyDown(element, { key });
}

test("create: default start/end times (00:01 / 23:59) compose as Europe/Zurich instants", async () => {
	renderSheet("board", {});

	fireEvent.input(screen.getByLabelText("Name"), {
		target: { value: "Autumn Mixer" },
	});
	await pasteDate("Starts", "2026-11-03");
	await pasteDate("Ends", "2026-11-05");

	const createButton = screen.getByRole("button", { name: /^Create/ });
	await waitFor(() => {
		expect(createButton).not.toBeDisabled();
	});
	fireEvent.click(createButton);

	await waitFor(() => {
		expect(mutateAsync).toHaveBeenCalledTimes(1);
	});
	const call = mutateAsync.mock.calls[0][0] as {
		name: string;
		startsAtLocal: string;
		endsAtLocal: string;
	};
	expect(call.name).toBe("Autumn Mixer");
	// November is CET (Europe/Zurich, UTC+01:00): 00:01 local on the 3rd is
	// 23:01Z on the 2nd; 23:59 local on the 5th is 22:59Z the same day.
	expect(utcFromLocal(call.startsAtLocal)).toBe(
		Date.parse("2026-11-02T23:01:00Z")
	);
	expect(utcFromLocal(call.endsAtLocal)).toBe(
		Date.parse("2026-11-05T22:59:00Z")
	);
});

test("create: composes start/end as Europe/Zurich instants regardless of host TZ", async () => {
	// Regression for the old sheet, which composed `new Date(y, m, d, h, min)`
	// in the HOST's local zone. CI runs with TZ=UTC (a non-Zurich host), so
	// under the old code 00:01 would land at 00:01Z — an hour off Zurich's
	// CEST offset — and there would be no `startsAtLocal` key on the call at
	// all (the old mutation args were numeric `startsAt`/`endsAt`).
	renderSheet("board", {});

	fireEvent.input(screen.getByLabelText("Name"), {
		target: { value: "Regression Check" },
	});
	await pasteDate("Starts", "2026-09-20");
	await pasteDate("Ends", "2026-09-20");

	const createButton = screen.getByRole("button", { name: /^Create/ });
	await waitFor(() => {
		expect(createButton).not.toBeDisabled();
	});
	fireEvent.click(createButton);

	await waitFor(() => {
		expect(mutateAsync).toHaveBeenCalledTimes(1);
	});
	const call = mutateAsync.mock.calls[0][0] as {
		startsAtLocal: string;
		endsAtLocal: string;
	};
	// September is CEST (UTC+02:00): 00:01 local -> 22:01Z the prior day;
	// 23:59 local -> 21:59Z the same day.
	expect(utcFromLocal(call.startsAtLocal)).toBe(
		new Date("2026-09-19T22:01:00.000Z").getTime()
	);
	expect(utcFromLocal(call.endsAtLocal)).toBe(
		new Date("2026-09-20T21:59:00.000Z").getTime()
	);
});

test("create: an inverted interval (start after end) disables Create with a distinct reason", async () => {
	renderSheet("board", {});

	fireEvent.input(screen.getByLabelText("Name"), {
		target: { value: "Autumn Mixer" },
	});

	const createButton = screen.getByRole("button", { name: /^Create/ });
	// Missing dates: the original "add a name and both dates" reason.
	expect(createButton).toBeDisabled();
	expect(createButton).toHaveAttribute(
		"aria-description",
		"Add a name and both dates first"
	);

	// Starts AFTER ends — name + both dates are present, but the composed
	// interval is inverted, so the reason must call that out distinctly
	// rather than repeat the (now false) missing-fields message.
	await pasteDate("Starts", "2026-11-05");
	await pasteDate("Ends", "2026-11-03");

	await waitFor(() => {
		expect(createButton).toHaveAttribute(
			"aria-description",
			"The start must be on or before the end."
		);
	});
	expect(createButton).toBeDisabled();
});

test("edit: the start time picker seeds from startsAtLocal (Zurich wall clock, not the host TZ) and recomposes it on change", async () => {
	renderSheet("board", { event });
	fireEvent.click(screen.getByRole("button", { name: /Unlock to edit/ }));
	await waitFor(() => screen.getByRole("textbox", { name: "Name" }));

	const startsValue = propertyRowValue("Starts");
	const hour = startsValue.querySelector<HTMLElement>('[data-type="hour"]');
	const minute = startsValue.querySelector<HTMLElement>(
		'[data-type="minute"]'
	);
	if (!hour || !minute) throw new Error("time segments not found");

	// Fixture's `startsAtLocal` is fixed at 2026-10-01T20:00 Europe/Zurich
	// (CEST). Under CI's TZ=UTC, the OLD epoch-seeded code would show 18:00
	// (the raw UTC hour) — this pins the zoned wall clock instead.
	expect(hour).toHaveAttribute("data-value", "20");
	expect(minute).toHaveAttribute("data-value", "0");

	adjustSegment(minute, "ArrowUp");
	// A segment edit only changes the draft; Enter commits it.
	fireEvent.keyDown(minute, { key: "Enter" });

	await waitFor(() => {
		expect(mutateAsync).toHaveBeenCalledTimes(1);
	});
	const call = mutateAsync.mock.calls[0][0] as {
		eventId: string;
		startsAtLocal: string;
	};
	expect(call.eventId).toBe("event1");
	// 20:01 Zurich (CEST, +02:00) -> 18:01Z.
	expect(utcFromLocal(call.startsAtLocal)).toBe(
		Date.parse("2026-10-01T18:01:00Z")
	);
});

test("detail (board): attendees still loading shows a skeleton, not the empty copy", () => {
	attendeesData = undefined;
	renderSheet("board", { event });
	expect(document.querySelector("[data-skeleton-list]")).toBeInTheDocument();
	expect(screen.queryByText("No one has registered yet")).toBeNull();
});

test("detail (board): no attendees shows the empty copy", () => {
	attendeesData = [];
	renderSheet("board", { event });
	expect(screen.getByText("No one has registered yet")).toBeInTheDocument();
	expect(document.querySelector("[data-skeleton-list]")).toBeNull();
});

const REFUSED = new ConvexError({
	code: "Forbidden",
	message: "You can't do that.",
});

test("a refused delete shows the reason in the footer and keeps the sheet open", async () => {
	mutateAsync.mockRejectedValueOnce(REFUSED);
	const onOpenChange = vi.fn();
	renderSheet("board", { event, onOpenChange });
	fireEvent.click(screen.getByRole("button", { name: /Delete event/ }));
	await screen.findByText("Delete event?");
	const footer = screen.getByRole("button", {
		name: /Cancel/,
		hidden: true,
	}).parentElement!;
	fireEvent.click(
		within(footer).getByRole("button", { name: /Delete/, hidden: true })
	);
	expect(await screen.findByText("You can't do that.")).toBeInTheDocument();
	expect(onOpenChange).not.toHaveBeenCalled();
});

test("a refused delete keeps its reason when the live row is replaced by a same-id copy", async () => {
	mutateAsync.mockRejectedValueOnce(REFUSED);
	const [live, setLive] = createSignal<Doc<"events">>(event);
	renderAtEvents(() => (
		<ConfirmProvider>
			<AbilityProvider role="board">
				<OpenLinkProvider>
					<EventSheet open onOpenChange={() => {}} event={live()} />
				</OpenLinkProvider>
			</AbilityProvider>
		</ConfirmProvider>
	));
	fireEvent.click(screen.getByRole("button", { name: /Delete event/ }));
	await screen.findByText("Delete event?");
	const footer = screen.getByRole("button", {
		name: /Cancel/,
		hidden: true,
	}).parentElement!;
	fireEvent.click(
		within(footer).getByRole("button", { name: /Delete/, hidden: true })
	);
	expect(await screen.findByText("You can't do that.")).toBeInTheDocument();

	setLive((previous) => ({ ...previous, name: "Open House (live)" }));

	await Promise.resolve();
	expect(screen.getByText("You can't do that.")).toBeInTheDocument();
});

test("a refused rename shows the reason under the details", async () => {
	mutateAsync.mockRejectedValueOnce(REFUSED);
	renderSheet("board", { event });
	fireEvent.click(screen.getByRole("button", { name: /Unlock to edit/ }));
	const field = await waitFor(() =>
		screen.getByRole("textbox", { name: "Name" })
	);
	fireEvent.input(field, { target: { value: "Renamed Night" } });
	fireEvent.blur(field);
	expect(await screen.findByText("You can't do that.")).toBeInTheDocument();
});

test("morph: the event's date columns pair with the sheet's date rows", () => {
	// The phase column is hidden (the table groups by it).
	const row = tableRowKeys(
		eventColumns().filter((column) => column.id !== "phase"),
		eventRows([event as Doc<"events">], [])![0]
	);
	expect(row.title).toBe("name");
	expect(row.cells).toEqual(["startsAt", "endsAt"]);

	renderSheet("board", { event });
	// The name is the row's title and flies into the sheet title, so the
	// plain "Name" row carries no key.
	expect(sheetKeys()).toEqual(["startsAt", "endsAt"]);
	expect(
		screen.getByRole("heading", { name: "Open House" })
	).toBeInTheDocument();
});

test("the header says 'New event' in create mode", () => {
	renderSheet("board", {});
	expect(
		screen.getByRole("heading", { name: "New event" })
	).toBeInTheDocument();
});

function discardPrompt(): HTMLElement | null {
	return screen.queryByRole("dialog", { name: "Discard new event?" });
}

test("create: a typed name asks before Escape throws it away; Discard closes", async () => {
	const onOpenChange = vi.fn();
	renderSheet("board", { onOpenChange });
	fireEvent.input(screen.getByLabelText("Name"), {
		target: { value: "Open House" },
	});
	const sheet = screen.getByRole("dialog", { name: "New event" });
	await askToDiscard(sheet, "Discard new event?");
	expect(onOpenChange).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "Discard" }));
	await waitFor(() => {
		expect(onOpenChange).toHaveBeenCalledWith(false);
	});
});

test("create: an untouched form closes on Escape without asking", async () => {
	const onOpenChange = vi.fn();
	renderSheet("board", { onOpenChange });
	const sheet = screen.getByRole("dialog", { name: "New event" });
	await waitFor(() => {
		fireEvent.keyDown(sheet, { key: "Escape" });
		expect(onOpenChange).toHaveBeenCalledWith(false);
	});
	expect(discardPrompt()).toBeNull();
});

test("edit: a rename says Saving… then Changes saved", async () => {
	let resolve!: (value: string) => void;
	mutateAsync.mockImplementationOnce(
		() =>
			new Promise<string>((onResolve) => {
				resolve = onResolve;
			})
	);
	renderSheet("board", { event });
	fireEvent.click(screen.getByRole("button", { name: /Unlock to edit/ }));
	const field = await waitFor(() =>
		screen.getByRole("textbox", { name: "Name" })
	);
	fireEvent.input(field, { target: { value: "Renamed Night" } });
	fireEvent.blur(field);
	const status = screen.getByRole("status", { name: "Save status" });
	await waitFor(() => {
		expect(status).toHaveTextContent("Saving…");
	});
	resolve("event1");
	await waitFor(() => {
		expect(status).toHaveTextContent("Changes saved");
	});
});

// --- keyboard actions ----------------------------------------------------

/** An input outside the sheet's own, to press a key "while typing". */
function typingInput(): HTMLInputElement {
	const input = document.createElement("input");
	document.body.append(input);
	return input;
}

test("Delete opens the delete confirm once for the open event", async () => {
	renderSheet("board", { event });
	fireEvent.keyDown(document, { key: "Delete" });
	await screen.findByText("Delete event?");
	expect(screen.getAllByText("Delete event?")).toHaveLength(1);
	expect(mutateAsync).not.toHaveBeenCalled();
});

test("Delete leaves the event alone under an attendee's peek, and answers again once it closes", async () => {
	const [isPeekOpen, setPeekOpen] = createSignal(true);
	renderAtEvents(() => (
		<ConfirmProvider>
			<AbilityProvider role="board">
				<OpenLinkProvider>
					<EventSheet open onOpenChange={() => {}} event={event} />
					{/* Stands in for the person's peek, a sheet over this one. */}
					<Sheet.Root open={isPeekOpen()} onOpenChange={() => {}}>
						<Sheet.Header>
							<Sheet.Title>Ada Lovelace</Sheet.Title>
						</Sheet.Header>
					</Sheet.Root>
				</OpenLinkProvider>
			</AbilityProvider>
		</ConfirmProvider>
	));
	fireEvent.keyDown(document, { key: "Delete" });
	await new Promise((resolve) => {
		setTimeout(resolve, 0);
	});
	expect(screen.queryByText("Delete event?")).toBeNull();
	setPeekOpen(false);
	await waitFor(() => {
		expect(
			screen.queryByRole("dialog", { name: "Ada Lovelace" })
		).toBeNull();
	});
	fireEvent.keyDown(document, { key: "Delete" });
	await screen.findByText("Delete event?");
});

test("Delete is ignored while typing", async () => {
	renderSheet("board", { event });
	const input = typingInput();
	fireEvent.keyDown(input, { key: "Delete" });
	input.remove();
	await Promise.resolve();
	expect(screen.queryByText("Delete event?")).toBeNull();
});

test("Delete is ignored while the sheet is shut", async () => {
	renderSheet("board", { event, open: false });
	fireEvent.keyDown(document, { key: "Delete" });
	await Promise.resolve();
	expect(screen.queryByText("Delete event?")).toBeNull();
});

test("Delete is ignored for a member", async () => {
	renderSheet("member", { event });
	fireEvent.keyDown(document, { key: "Delete" });
	await Promise.resolve();
	expect(screen.queryByText("Delete event?")).toBeNull();
});

test("a delete refused by key shows in the footer, survives a same-id copy and clears for another event", async () => {
	mutateAsync.mockRejectedValueOnce(REFUSED);
	const [live, setLive] = createSignal<Doc<"events">>(event);
	renderAtEvents(() => (
		<ConfirmProvider>
			<AbilityProvider role="board">
				<OpenLinkProvider>
					<EventSheet open onOpenChange={() => {}} event={live()} />
				</OpenLinkProvider>
			</AbilityProvider>
		</ConfirmProvider>
	));
	fireEvent.keyDown(document, { key: "Delete" });
	await screen.findByText("Delete event?");
	const footer = screen.getByRole("button", {
		name: /Cancel/,
		hidden: true,
	}).parentElement!;
	fireEvent.click(
		within(footer).getByRole("button", { name: /Delete/, hidden: true })
	);
	expect(await screen.findByText("You can't do that.")).toBeInTheDocument();

	setLive((previous) => ({ ...previous, name: "Open House (live)" }));
	await Promise.resolve();
	expect(screen.getByText("You can't do that.")).toBeInTheDocument();

	setLive((previous) => ({ ...previous, _id: "event2" }) as never);
	await waitFor(() => {
		expect(screen.queryByText("You can't do that.")).toBeNull();
	});
});

test("Delete confirmed by key deletes the event and closes the sheet", async () => {
	const onOpenChange = vi.fn();
	renderSheet("board", { event, onOpenChange });
	fireEvent.keyDown(document, { key: "Delete" });
	await screen.findByText("Delete event?");
	const footer = screen.getByRole("button", {
		name: /Cancel/,
		hidden: true,
	}).parentElement!;
	fireEvent.click(
		within(footer).getByRole("button", { name: /Delete/, hidden: true })
	);
	await waitFor(() => {
		expect(mutateAsync).toHaveBeenCalledWith({ eventId: "event1" });
	});
	await waitFor(() => {
		expect(onOpenChange).toHaveBeenCalledWith(false);
	});
});

test("the Delete button names its key in a chip while peeking", () => {
	renderAtEvents(() => (
		<ShortcutPeekProvider>
			<ShortcutPeekButton />
			<ConfirmProvider>
				<AbilityProvider role="board">
					<OpenLinkProvider>
						<EventSheet
							open
							onOpenChange={() => {}}
							event={event}
						/>
					</OpenLinkProvider>
				</AbilityProvider>
			</ConfirmProvider>
		</ShortcutPeekProvider>
	));
	const remove = screen.getByRole("button", { name: /Delete event/ });
	expect(remove).toHaveAttribute("aria-keyshortcuts", "Delete");
	expect(remove.querySelector("kbd")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: /shortcut/i }));
	expect(remove.querySelector("kbd")).not.toBeNull();
});

async function fillCreateForm(): Promise<void> {
	fireEvent.input(screen.getByLabelText("Name"), {
		target: { value: "Autumn Mixer" },
	});
	await pasteDate("Starts", "2026-11-03");
	await pasteDate("Ends", "2026-11-05");
	await waitFor(() => {
		expect(
			screen.getByRole("button", { name: /^Create/ })
		).not.toBeDisabled();
	});
}

test("Mod+Enter creates the event from a filled form, once", async () => {
	renderSheet("board", {});
	await fillCreateForm();
	fireEvent.keyDown(document, { key: "Enter", ctrlKey: true });
	await waitFor(() => {
		expect(mutateAsync).toHaveBeenCalledTimes(1);
	});
});

test("Mod+Enter creates the event from inside a field: it types nothing", async () => {
	renderSheet("board", {});
	await fillCreateForm();
	fireEvent.keyDown(screen.getByLabelText("Name"), {
		key: "Enter",
		ctrlKey: true,
	});
	await waitFor(() => {
		expect(mutateAsync).toHaveBeenCalledTimes(1);
	});
});

test("Mod+Enter does nothing on an incomplete form, or when shut", async () => {
	renderSheet("board", {});
	fireEvent.keyDown(screen.getByLabelText("Name"), {
		key: "Enter",
		ctrlKey: true,
	});
	cleanup();
	renderSheet("board", { open: false });
	fireEvent.keyDown(document, { key: "Enter", ctrlKey: true });
	await Promise.resolve();
	expect(mutateAsync).not.toHaveBeenCalled();
});

test("the Create button names its key in a chip while peeking", () => {
	renderAtEvents(() => (
		<ShortcutPeekProvider>
			<ShortcutPeekButton />
			<ConfirmProvider>
				<AbilityProvider role="board">
					<OpenLinkProvider>
						<EventSheet open onOpenChange={() => {}} />
					</OpenLinkProvider>
				</AbilityProvider>
			</ConfirmProvider>
		</ShortcutPeekProvider>
	));
	const create = screen.getByRole("button", { name: /^Create/ });
	expect(create.querySelector("kbd")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: /shortcut/i }));
	expect(create.querySelector("kbd")).not.toBeNull();
});

// The picture's real save path: EventPicture -> patchPicture -> reportSave ->
// the sheet's save status and the Details error area. Mutations are routed by
// their args (generated `api` references are not `===`-stable).
const PICTURE_REFUSED = new ConvexError({
	code: "TvImageInvalid",
	message: "That is not an image.",
});

/** A promise settled from outside, for holding a request open. */
function deferred<Value>() {
	const settle: { resolve?: (value: Value) => void } = {};
	const promise = new Promise<Value>((done) => {
		settle.resolve = done;
	});
	return {
		promise,
		resolve(value: Value) {
			settle.resolve?.(value);
		},
	};
}

function routePictureCalls(
	save: (args: Record<string, unknown>) => Promise<string>
) {
	mutateAsync.mockImplementation((args) => {
		const call = args as Record<string, unknown>;
		if (Object.keys(call).length === 0)
			return Promise.resolve("https://upload.example.com/u");
		if ("fileId" in call) return Promise.resolve("discarded");
		return save(call);
	});
}

async function pickPicture() {
	renderSheet("board", { event });
	fireEvent.click(screen.getByRole("button", { name: /Unlock to edit/ }));
	const input = await screen.findByLabelText("Event picture file");
	fireEvent.change(input, {
		target: {
			files: [new File(["x"], "poster.png", { type: "image/png" })],
		},
	});
}

function discards() {
	return mutateAsync.mock.calls.filter(
		([args]) => typeof args === "object" && args && "fileId" in args
	);
}

function pictureSaves() {
	return mutateAsync.mock.calls.filter(
		([args]) => typeof args === "object" && args && "pictureId" in args
	);
}

function stubUpload() {
	vi.stubGlobal(
		"fetch",
		vi.fn(() =>
			Promise.resolve(
				new Response(JSON.stringify({ storageId: "stor1" }), {
					status: 200,
				})
			)
		)
	);
}

test("a refused picture shows its reason once, discards the upload once and reports a failed save", async () => {
	stubUpload();
	routePictureCalls(() => Promise.reject(PICTURE_REFUSED));
	await pickPicture();
	expect(
		await screen.findByText("That is not an image.")
	).toBeInTheDocument();
	await waitFor(() => {
		expect(discards()).toHaveLength(1);
	});
	expect(discards()[0][0]).toEqual({ fileId: "stor1" });
	expect(screen.getAllByText("That is not an image.")).toHaveLength(1);
	expect(
		await screen.findByRole("button", { name: "Retry" })
	).toBeInTheDocument();
	vi.unstubAllGlobals();
});

test("a transient failure keeps the upload and Retry sends the same picture", async () => {
	stubUpload();
	let attempt = 0;
	routePictureCalls(() => {
		attempt += 1;
		return attempt === 1
			? Promise.reject(new Error("network"))
			: Promise.resolve("event1");
	});
	await pickPicture();
	const retry = await screen.findByRole("button", { name: "Retry" });
	expect(discards()).toHaveLength(0);
	fireEvent.click(retry);
	await waitFor(() => {
		expect(pictureSaves()).toHaveLength(2);
	});
	expect(pictureSaves().map(([args]) => args)).toEqual([
		{ eventId: "event1", pictureId: "stor1" },
		{ eventId: "event1", pictureId: "stor1" },
	]);
	expect(await screen.findByText("Changes saved")).toBeInTheDocument();
	expect(discards()).toHaveLength(0);
	vi.unstubAllGlobals();
});

test("a picture save reports to the save status like the other fields", async () => {
	stubUpload();
	const gate = deferred<string>();
	routePictureCalls(() => gate.promise);
	await pickPicture();
	expect(await screen.findByText("Saving…")).toBeInTheDocument();
	gate.resolve("event1");
	expect(await screen.findByText("Changes saved")).toBeInTheDocument();
	vi.unstubAllGlobals();
});

// --- details: name, description, and the time range ----------------------

/** Pastes a whole date into a date field (its first editable segment). */
function pasteWholeDate(field: HTMLElement, iso: string): void {
	const segment = field.querySelector<HTMLElement>(
		'[data-part="segment"][data-editable]'
	);
	if (!segment) throw new Error("no date segment");
	segment.focus();
	fireEvent.paste(segment, {
		clipboardData: { getData: () => iso } as unknown as DataTransfer,
	});
}

test("blanking the name and blurring sends nothing and shows Required.", async () => {
	renderSheet("board", { event });
	fireEvent.click(screen.getByRole("button", { name: /Unlock to edit/ }));
	const field = await waitFor(() =>
		screen.getByRole("textbox", { name: "Name" })
	);
	fireEvent.input(field, { target: { value: "" } });
	fireEvent.blur(field);
	expect(await screen.findByText("Required.")).toBeInTheDocument();
	expect(mutateAsync).not.toHaveBeenCalled();
});

test("clearing the description and blurring sends description null", async () => {
	renderSheet("board", {
		event: {
			...(event as Record<string, unknown>),
			description: "Bring a friend",
		},
	});
	fireEvent.click(screen.getByRole("button", { name: /Unlock to edit/ }));
	const field = await waitFor(() =>
		screen.getByRole("textbox", { name: "Description" })
	);
	fireEvent.input(field, { target: { value: "" } });
	fireEvent.blur(field);
	await waitFor(() => {
		expect(mutateAsync).toHaveBeenCalledWith({
			eventId: "event1",
			description: null,
		});
	});
});

test("a start date after the end sends nothing on blur and says so", async () => {
	renderSheet("board", { event });
	fireEvent.click(screen.getByRole("button", { name: /Unlock to edit/ }));
	await waitFor(() => screen.getByRole("textbox", { name: "Name" }));
	pasteWholeDate(propertyRowValue("Starts"), "2026-10-05");
	const outside = typingInput();
	outside.focus();
	expect(
		await screen.findByText("Starts after the end.")
	).toBeInTheDocument();
	expect(mutateAsync).not.toHaveBeenCalled();
});

test("a full start date sends one update on blur, not one per segment", async () => {
	renderSheet("board", { event });
	fireEvent.click(screen.getByRole("button", { name: /Unlock to edit/ }));
	await waitFor(() => screen.getByRole("textbox", { name: "Name" }));
	pasteWholeDate(propertyRowValue("Starts"), "2026-09-30");
	expect(mutateAsync).not.toHaveBeenCalled();
	const outside = typingInput();
	outside.focus();
	await waitFor(() => {
		expect(mutateAsync).toHaveBeenCalledTimes(1);
	});
	expect(mutateAsync).toHaveBeenCalledWith({
		eventId: "event1",
		startsAtLocal: "2026-09-30T20:00:00+02:00[Europe/Zurich]",
	});
});

test("an end time before the start reverts, and says so on the time picker", async () => {
	renderSheet("board", { event });
	fireEvent.click(screen.getByRole("button", { name: /Unlock to edit/ }));
	await waitFor(() => screen.getByRole("textbox", { name: "Name" }));
	const endsValue = propertyRowValue("Ends");
	const hour = endsValue.querySelector<HTMLElement>('[data-type="hour"]');
	if (!hour) throw new Error("time segments not found");
	// 22:00 down to 19:00: the start is 20:00, so the last step is refused.
	adjustSegment(hour, "ArrowDown");
	adjustSegment(hour, "ArrowDown");
	adjustSegment(hour, "ArrowDown");
	const outside = typingInput();
	outside.focus();

	const message = await screen.findByText("Ends before the start.");
	const described = document.querySelector<HTMLElement>(
		`[aria-describedby~="${message.id}"]`
	);
	if (!described) throw new Error("no field describes the message");
	// The message belongs to the time picker, not the date beside it.
	expect(described.contains(hour)).toBe(true);
	expect(
		described.contains(
			endsValue.querySelector<HTMLElement>(
				'[data-part="segment"][data-editable]'
			)
		)
	).toBe(false);
	// Blur commits the refused 19:00 and nothing is saved: the steps made no save.
	expect(mutateAsync).not.toHaveBeenCalled();
	// The refused value reverts: the end shows its saved hour again.
	expect(hour).toHaveAttribute("data-value", "22");
});

const OTHER_EVENT = {
	...(event as Record<string, unknown>),
	_id: "event2",
	name: "Second Night",
	startsAt: Date.parse("2026-11-02T08:30:00Z"),
	endsAt: Date.parse("2026-11-02T10:00:00Z"),
	startsAtLocal: "2026-11-02T09:30:00+01:00[Europe/Zurich]",
	endsAtLocal: "2026-11-02T11:00:00+01:00[Europe/Zurich]",
} as never;

/** The details section, editing, over a signal the test can move to another event. */
function renderEditingDetails() {
	const [current, setCurrent] = createSignal<Doc<"events">>(event);
	render(() => (
		<Accordion.Root multiple value={["details"]}>
			<EventDetailsItem
				event={current}
				isEditing={() => true}
				isOpen={() => true}
				canManage={true}
			/>
		</Accordion.Root>
	));
	return setCurrent;
}

test("a write for the event the edit began on keeps that event's times", () => {
	const shown = OTHER_EVENT as Doc<"events">;
	const began = event as Doc<"events">;
	expect(editBase(shown, began._id, began)).toBe(began);
	expect(editBase(shown, shown._id, began)).toBe(shown);
	expect(editBase(shown, undefined, began)).toBe(shown);
});

test("a refused end time is cleared when the sheet moves to another event", async () => {
	const setCurrent = renderEditingDetails();
	const hour =
		propertyRowValue("Ends").querySelector<HTMLElement>(
			'[data-type="hour"]'
		);
	if (!hour) throw new Error("time segments not found");
	adjustSegment(hour, "ArrowDown");
	adjustSegment(hour, "ArrowDown");
	adjustSegment(hour, "ArrowDown");
	const outside = typingInput();
	outside.focus();
	expect(
		await screen.findByText("Ends before the start.")
	).toBeInTheDocument();
	setCurrent(OTHER_EVENT);
	await waitFor(() => {
		expect(screen.queryByText("Ends before the start.")).toBeNull();
	});
});

test("edit mode survives a save: a live refetch of the same event keeps the sheet unlocked", async () => {
	const [current, setCurrent] = createSignal<Doc<"events">>(
		event as Doc<"events">
	);
	renderAtEvents(() => (
		<ConfirmProvider>
			<AbilityProvider role="board">
				<OpenLinkProvider>
					<EventSheet
						open
						onOpenChange={() => {}}
						event={current()}
					/>
				</OpenLinkProvider>
			</AbilityProvider>
		</ConfirmProvider>
	));
	fireEvent.click(screen.getByRole("button", { name: /Unlock to edit/ }));
	await waitFor(() => {
		expect(
			screen.getByRole("textbox", { name: "Name" })
		).toBeInTheDocument();
	});
	// The query pushes the saved row: a new object with the same id.
	setCurrent({ ...(event as Doc<"events">), name: "Renamed Night" });
	await waitFor(() => {
		expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue(
			"Renamed Night"
		);
	});
});

test("History (board): the section is there, and its log waits until it is opened", () => {
	renderSheet("board", { event });
	expect(screen.queryByTestId("log-view")).toBeNull();
});

test("History (member): no log section", () => {
	renderSheet("member", { event });
	expect(screen.queryByTestId("log-view")).toBeNull();
	expect(screen.queryByText("Open in log")).toBeNull();
});
