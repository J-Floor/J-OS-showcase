// @vitest-environment happy-dom
import { Sheet, ShortcutPeekProvider } from "@j-os/design-system";
import { cleanup, fireEvent, screen, waitFor } from "@solidjs/testing-library";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { createSignal } from "solid-js";
import { afterEach, expect, onTestFinished, test, vi } from "vitest";

import type { PersonStatus } from "../../../../convex/lib/derive.ts";
import { headline } from "../../../../convex/lib/statusLabel.ts";
import type { PersonRow } from "../../../../convex/people.ts";
import {
	keyedIn,
	keyedValue,
	morphKeyOf,
} from "../../../../test-stubs/morphKeys.tsx";
import {
	OpenLinkContext,
	type OpenLink,
} from "../../../shared/entity/openLink.tsx";
import { factLine } from "../../../shared/log/lifecycleCopy.ts";
import { ShortcutPeekButton } from "../../../shared/ShortcutPeekButton.tsx";

afterEach(cleanup);

// `PersonDetail` calls `useMutation(api.people.completeBoardStep)` directly
// (for the Status section's board-task "Done" button) and opens two more
// `useQuery` subscriptions: the Log section's log, `api.log.forSubject`
// (only while the Log section is open), and, in the Info section's read-only view,
// `api.people.attendedEvents`. Stub all three so the sheet renders without a
// `ConvexProvider` — and, unlike `MembersTab.test.tsx`'s blanket
// `data: () => undefined` stub (which only ever exercises `PersonTimeline`'s
// loading fallback), hand back real rows so each query's actual wiring gets
// checked, not just its `Show` guard.
//
// Convex's `api` is a proxy whose refs aren't `===`-stable (see
// `InventoryPage.test.tsx`), so the mock routes by the query's stable string
// name via `getFunctionName` rather than by reference.
//
// `timelineQueryCalls` counts ONLY the Log subscription, so the Log
// section's lazy mount is still provable: the Info section's
// `attendedEvents` query is open by default regardless of the Log section, and
// counting it too would make that assertion fail for the wrong reason.
const {
	completeBoardStepMock,
	timelineRows,
	attendedEventsRows,
	timelineQueryCalls,
	flaggedLinks,
} = vi.hoisted(() => ({
	completeBoardStepMock: vi.fn(() => Promise.resolve()),
	timelineRows: {
		current: [] as Record<string, unknown>[],
	},
	attendedEventsRows: {
		current: [] as Record<string, unknown>[] | undefined,
	},
	timelineQueryCalls: { count: 0 },
	flaggedLinks: { current: Object.create(null) as Record<string, string> },
}));

// The Log section's rows open through the router; the sheet is rendered
// here without the shell's link opener (see renderSectionKeys).
vi.mock("@solidjs/router", async (original) => ({
	...(await original<typeof import("@solidjs/router")>()),
	useNavigate: () => vi.fn(),
}));
vi.mock("convex-solidjs", () => ({
	useMutation: () => ({
		mutateAsync: completeBoardStepMock,
		mutate: vi.fn(),
		data: () => {},
		error: () => {},
		isLoading: () => false,
		reset: vi.fn(),
	}),
	useQuery: (function_: unknown) => {
		const name = getFunctionName(
			function_ as Parameters<typeof getFunctionName>[0]
		);
		if (name === "people:attendedEvents") {
			return {
				data: () => attendedEventsRows.current,
				isLoading: () => false,
				error: () => {},
			};
		}
		if (name === "linkSafety:flagged") {
			return {
				data: () => flaggedLinks.current,
				isLoading: () => false,
				error: () => {},
			};
		}
		timelineQueryCalls.count += 1;
		return {
			data: () => timelineRows.current,
			isLoading: () => false,
			error: () => {},
		};
	},
	// The Status section's "Signed" line opens the agreement on click, which
	// resolves its URL through the raw client rather than a subscription.
	useConvexClient: () => ({ query: () => Promise.resolve(null) }),
}));

import { renderAs } from "../../../../test-stubs/renderAs.tsx";

import { PersonDetail } from "./PersonDetail.tsx";

/** The sheet around the detail is open. */
function isShown(): boolean {
	return true;
}

const ACTIVE_MEMBER: PersonStatus = {
	tier: "member",
	stage: "active",
	tone: "success",
	flags: [],
	facts: [
		{ id: "role", tier: "member" },
		{ id: "state", stage: "active", tone: "success" },
		{ id: "since", days: 10 },
		{ id: "agreement", state: "signed", variant: "member" },
		{ id: "door", state: "open" },
	],
	boardTasks: [],
	sinceDays: 10,
};

function person(
	over: Record<string, unknown> & { status: PersonStatus }
): PersonRow {
	return {
		_id: "p1",
		_creationTime: 0,
		email: "ada@example.com",
		firstName: "Ada",
		lastName: "Lovelace",
		tier: "member",
		stage: "active",
		...over,
	} as unknown as PersonRow;
}

afterEach(() => {
	completeBoardStepMock.mockClear();
	timelineRows.current = [];
	attendedEventsRows.current = [];
	timelineQueryCalls.count = 0;
});

test("renders every status fact as its own labelled line", () => {
	renderAs("board", () => (
		<PersonDetail
			isOpen={isShown}
			person={person({ status: ACTIVE_MEMBER })}
		/>
	));
	// The label AND the value, next to each other — the point of the rewrite is
	// that no line needs decoding from its position. Worded by the UI's copy
	// module, so this also pins that the sheet routes through it.
	for (const fact of ACTIVE_MEMBER.facts) {
		const line = factLine(fact);
		expect(screen.getByText(line.label)).toBeInTheDocument();
		expect(screen.getByText(line.value)).toBeInTheDocument();
	}
	// And specifically: the value never repeats its own label.
	expect(screen.getByText("Agreement")).toBeInTheDocument();
	expect(screen.getByText("Signed")).toBeInTheDocument();
	expect(screen.queryByText("Member agreement signed")).toBeNull();
});

test("opens Status, Info and Notes by default, and leaves the Log section closed", () => {
	renderAs("board", () => (
		<PersonDetail
			isOpen={isShown}
			person={person({ status: ACTIVE_MEMBER })}
		/>
	));
	expect(screen.getByRole("button", { name: /Status/ })).toHaveAttribute(
		"aria-expanded",
		"true"
	);
	expect(screen.getByRole("button", { name: /Info/ })).toHaveAttribute(
		"aria-expanded",
		"true"
	);
	expect(screen.getByRole("button", { name: /Notes/ })).toHaveAttribute(
		"aria-expanded",
		"true"
	);
	expect(screen.getByRole("button", { name: /^Log/ })).toHaveAttribute(
		"aria-expanded",
		"false"
	);
});

test("does not subscribe to the timeline while the Log section is closed", () => {
	timelineRows.current = [
		{
			_id: "e1",
			at: 1_800_000_000_000,
			kind: "door",
			after: "force_off",
			actorName: "Sara",
		},
	];
	renderAs("board", () => (
		<PersonDetail
			isOpen={isShown}
			person={person({ status: ACTIVE_MEMBER })}
		/>
	));
	// `lazyMount` on the accordion: no query is opened at all, and no timeline
	// row is rendered, until the board asks for the history. The sheet is
	// re-mounted for every row they step through, so this is one Convex
	// subscription per row avoided.
	//
	// Only the closed direction is asserted here. Ark's accordion trigger does
	// not respond to a synthetic click under jsdom (verified: neither
	// `fireEvent.click`, a native `.click()`, nor Enter toggles `aria-expanded`,
	// on our wrapper OR on a bare `Ark.Accordion`), so the open direction is
	// Ark's contract rather than something this suite can drive.
	// `PersonTimeline.test.tsx` covers what renders once it is mounted.
	expect(timelineQueryCalls.count).toBe(0);
	expect(screen.queryByText("Door force_off")).toBeNull();
	expect(screen.getByRole("button", { name: /^Log/ })).toHaveAttribute(
		"aria-expanded",
		"false"
	);
});

test('"Open all logs" opens the person\'s rows while both sides are on', () => {
	renderAs("board", () => (
		<PersonDetail
			isOpen={isShown}
			person={person({ status: ACTIVE_MEMBER, _id: "p1" })}
		/>
	));
	expect(screen.getByRole("link", { name: "Open all logs" })).toHaveAttribute(
		"href",
		"/log?person=p1"
	);
});

test('shows "Came from" listing the attended event(s) when the person came through one', () => {
	attendedEventsRows.current = [
		{ eventId: "event1", name: "Hackathon Demo Night", confirmedAt: 0 },
		{ eventId: "event2", name: "Open House", confirmedAt: 0 },
	];
	renderAs("board", () => (
		<PersonDetail
			isOpen={isShown}
			person={person({ status: ACTIVE_MEMBER })}
		/>
	));
	expect(screen.getByText("Came from")).toBeInTheDocument();
	expect(
		screen.getByText("Hackathon Demo Night, Open House")
	).toBeInTheDocument();
});

test('renders no "Came from" row for a person who never attended an event', () => {
	renderAs("board", () => (
		<PersonDetail
			isOpen={isShown}
			person={person({ status: ACTIVE_MEMBER })}
		/>
	));
	expect(screen.queryByText("Came from")).toBeNull();
});

test("summarises the section with the headline, so a collapsed Status still says something", () => {
	renderAs("board", () => (
		<PersonDetail
			isOpen={isShown}
			person={person({ status: ACTIVE_MEMBER })}
		/>
	));
	expect(screen.getByText(headline(ACTIVE_MEMBER))).toBeInTheDocument();
});

test("shows what they told us when they applied, not just their contact details", () => {
	// These fields used to live only in the Applications sheet, so approving
	// someone hid the reason they were approved.
	renderAs("board", () => (
		<PersonDetail
			isOpen={isShown}
			person={person({
				status: ACTIVE_MEMBER,
				venture: {
					name: "Wardenclyffe",
					pastBuilt: "A coil, mostly",
					whyJoin: "Power for everyone",
					teamSize: 3,
				},
			})}
		/>
	));
	expect(screen.getByText("Past built")).toBeInTheDocument();
	expect(screen.getByText("A coil, mostly")).toBeInTheDocument();
	expect(screen.getByText("Why join")).toBeInTheDocument();
	// Absent fields leave no empty label behind — a board member has none of
	// this and should not read nine blank rows.
	expect(screen.queryByText("Description")).toBeNull();
	expect(screen.queryByText("Referral")).toBeNull();
});

test('clicking "Done" on a board task dispatches the step id to completeBoardStep, not the label', () => {
	renderAs("board", () => (
		<PersonDetail
			isOpen={isShown}
			person={person({
				tier: "member",
				stage: "onboarding",
				status: {
					...ACTIVE_MEMBER,
					stage: "onboarding",
					tone: "warning",
					boardTasks: [
						{ id: "whatsapp", label: "Add to WhatsApp group" },
					],
				},
			})}
		/>
	));
	expect(screen.getByText("Add to WhatsApp group")).toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: /Done/ }));
	expect(completeBoardStepMock).toHaveBeenCalledWith({
		personId: "p1",
		stepId: "whatsapp",
	});
});

/** What a text query skips to find the visible copy of a label: an editor's
 *  own hidden label (plus the testing library's defaults). */
const VISUALLY_HIDDEN = "script, style, [data-hidden]";

test("edit mode offers every field the read-only view shows", () => {
	// The Applications sheet used to be a separate component. Folding it into
	// this one meant porting BOTH halves, and the first pass only did the
	// read-only side — so turning on edit mode silently hid the applicant's own
	// answers. Whatever a person's profile displays, they must be able to edit.
	const venture = {
		name: "Wardenclyffe",
		description: "Wireless power",
		pastBuilt: "A coil, mostly",
		whyJoin: "Power for everyone",
		referral: "A friend",
	};
	const labels = ["Description", "Past built", "Why join", "Referral"];

	renderAs("board", () => (
		<PersonDetail
			isOpen={isShown}
			person={person({ status: ACTIVE_MEMBER, venture })}
		/>
	));
	for (const label of labels)
		expect(screen.getByText(label)).toBeInTheDocument();
	cleanup();

	renderAs("board", () => (
		<PersonDetail
			isOpen={isShown}
			person={person({ status: ACTIVE_MEMBER, venture })}
			editing
		/>
	));
	// Each editor also names itself with a hidden label of the same text.
	for (const label of labels)
		expect(
			screen.getByText(label, { ignore: VISUALLY_HIDDEN })
		).toBeInTheDocument();
});

// Production redacts a plain Error's message; only a ConvexError's data
// reaches the client, so that is what the sheet must show.
const EMAIL_IN_USE_MESSAGE = "Another person already uses that email address.";

function rejectNextUpdateWithClash(): void {
	completeBoardStepMock.mockImplementationOnce(() =>
		Promise.reject(
			new ConvexError({
				code: "EmailInUse",
				message: EMAIL_IN_USE_MESSAGE,
			})
		)
	);
}

function commitEmail(from: string, to: string): void {
	const field = screen.getByDisplayValue(from);
	fireEvent.input(field, { target: { value: to } });
	fireEvent.blur(field);
}

test("a refused email shows the server's reason and puts the stored email back", async () => {
	rejectNextUpdateWithClash();
	renderAs("board", () => (
		<PersonDetail
			isOpen={isShown}
			person={person({ status: ACTIVE_MEMBER, email: "old@example.com" })}
			editing
		/>
	));
	commitEmail("old@example.com", "taken@example.com");
	expect(await screen.findByRole("alert")).toHaveTextContent(
		EMAIL_IN_USE_MESSAGE
	);
	expect(completeBoardStepMock).toHaveBeenCalledWith(
		expect.objectContaining({ email: "taken@example.com" })
	);
	expect(screen.getByDisplayValue("old@example.com")).toBeInTheDocument();
	expect(screen.queryByDisplayValue("taken@example.com")).toBeNull();
});

test("a redacted server error shows a generic message, not the raw text", async () => {
	completeBoardStepMock.mockImplementationOnce(() =>
		Promise.reject(
			new Error("[CONVEX M(people:update)] [Request ID: 1] Server Error")
		)
	);
	renderAs("board", () => (
		<PersonDetail
			isOpen={isShown}
			person={person({ status: ACTIVE_MEMBER, email: "old@example.com" })}
			editing
		/>
	));
	commitEmail("old@example.com", "taken@example.com");
	expect(await screen.findByRole("alert")).toHaveTextContent(
		"Could not change the email."
	);
});

test("switching the sheet to another person clears the email error", async () => {
	rejectNextUpdateWithClash();
	const [current, setCurrent] = createSignal(
		person({ status: ACTIVE_MEMBER, _id: "p1", email: "old@example.com" })
	);
	renderAs("board", () => (
		<PersonDetail isOpen={isShown} person={current()} editing />
	));
	commitEmail("old@example.com", "taken@example.com");
	await screen.findByRole("alert");
	setCurrent(
		person({ status: ACTIVE_MEMBER, _id: "p2", email: "other@example.com" })
	);
	expect(screen.queryByRole("alert")).toBeNull();
});

test("a refusal that lands after switching person is not shown on the new one", async () => {
	const pending: { refuse?: (err: unknown) => void } = {};
	completeBoardStepMock.mockImplementationOnce(
		() =>
			new Promise<void>((_, reject) => {
				pending.refuse = reject;
			})
	);
	const [current, setCurrent] = createSignal(
		person({ status: ACTIVE_MEMBER, _id: "p1", email: "old@example.com" })
	);
	renderAs("board", () => (
		<PersonDetail isOpen={isShown} person={current()} editing />
	));
	commitEmail("old@example.com", "taken@example.com");
	setCurrent(
		person({ status: ACTIVE_MEMBER, _id: "p2", email: "other@example.com" })
	);
	pending.refuse?.(
		new ConvexError({ code: "EmailInUse", message: EMAIL_IN_USE_MESSAGE })
	);
	// Let the rejected commit settle before asserting nothing appeared.
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(screen.queryByRole("alert")).toBeNull();
});

test("a flagged venture link is shown as text, not a clickable anchor", () => {
	flaggedLinks.current = { "https://evil.example/": "MALWARE" };
	onTestFinished(() => {
		flaggedLinks.current = {};
	});
	renderAs("board", () => (
		<PersonDetail
			isOpen={isShown}
			person={person({
				status: ACTIVE_MEMBER,
				venture: {
					links: [
						{
							label: "",
							url: "https://evil.example/",
						},
						{ label: "", url: "https://good.example/" },
					],
				},
			})}
		/>
	));
	expect(screen.getByText(/https:\/\/evil\.example\//)).toBeInTheDocument();
	expect(screen.queryByRole("link", { name: /evil\.example/ })).toBeNull();
	expect(
		screen.getByRole("link", { name: /good\.example/ })
	).toBeInTheDocument();
});

test("a saved email shows the new address", () => {
	const [current, setCurrent] = createSignal(
		person({ status: ACTIVE_MEMBER, _id: "p1", email: "old@example.com" })
	);
	renderAs("board", () => (
		<PersonDetail isOpen={isShown} person={current()} editing />
	));
	commitEmail("old@example.com", "new@example.org");
	expect(completeBoardStepMock).toHaveBeenCalledWith(
		expect.objectContaining({ id: "p1", email: "new@example.org" })
	);
	setCurrent(
		person({ status: ACTIVE_MEMBER, _id: "p1", email: "new@example.org" })
	);
	expect(screen.getByDisplayValue("new@example.org")).toBeInTheDocument();
	expect(screen.queryByDisplayValue("old@example.com")).toBeNull();
});

test("a later successful email commit clears the error", async () => {
	rejectNextUpdateWithClash();
	renderAs("board", () => (
		<PersonDetail
			isOpen={isShown}
			person={person({ status: ACTIVE_MEMBER, email: "old@example.com" })}
			editing
		/>
	));
	commitEmail("old@example.com", "taken@example.com");
	await screen.findByRole("alert");
	commitEmail("old@example.com", "free@example.com");
	await vi.waitFor(() => {
		expect(screen.queryByRole("alert")).toBeNull();
	});
	expect(completeBoardStepMock).toHaveBeenLastCalledWith(
		expect.objectContaining({ email: "free@example.com" })
	);
});

test('renders the "Came from" row with a skeleton value while attended events load', () => {
	attendedEventsRows.current = undefined;
	const { container } = renderAs("board", () => (
		<PersonDetail
			isOpen={isShown}
			person={person({ status: ACTIVE_MEMBER })}
		/>
	));
	expect(screen.getByText("Came from")).toBeInTheDocument();
	expect(container.querySelector("[data-width]")).not.toBeNull();
});

/** A person carrying every field a roster column shows, so each sheet value
 *  that pairs with a column renders. */
function fullPerson(): PersonRow {
	return person({
		status: {
			...ACTIVE_MEMBER,
			facts: [
				...ACTIVE_MEMBER.facts,
				{ id: "access_until", at: Date.UTC(2030, 0, 1) },
			],
		},
		phone: "+41 79 000 00 00",
		vertical: ["ai"],
		hostedBy: "Sara",
		submittedAt: Date.UTC(2026, 0, 1),
		board: { score: 8 },
		venture: {
			name: "Engine Co",
			description: "Analytical engines",
			pastBuilt: "A difference engine",
			whyJoin: "Brilliant minds",
			productStage: "mvp",
			fundingStage: "pre_seed",
			teamSize: 2,
			referral: "Charles",
			links: [{ label: "Site", url: "https://engine.example/" }],
		},
	});
}

/** How many elements carry each morph key. */
function keyCounts(root: ParentNode): Map<string, number> {
	const counts = new Map<string, number>();
	for (const element of keyedIn(root)) {
		const key = morphKeyOf(element) ?? "";
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	return counts;
}

const READ_ONLY_KEYS = [
	"createdAt",
	"description",
	"email",
	"fundingStage",
	"hostedById",
	"links",
	"notes",
	"pastBuilt",
	"phone",
	"productStage",
	"referral",
	"teamSize",
	"timeRemaining",
	"ventureName",
	"vertical",
	"whyJoin",
];

test("each sheet value showing a roster column carries that column's key, once", () => {
	const { container } = renderAs("board", () => (
		<PersonDetail isOpen={isShown} person={fullPerson()} />
	));
	const counts = keyCounts(container);
	expect(
		[...counts.keys()].sort((left, right) => left.localeCompare(right))
	).toEqual(READ_ONLY_KEYS);
	for (const key of READ_ONLY_KEYS) expect(counts.get(key)).toBe(1);
	// The name lives in the sheet title's halves and the score in the
	// Applications footer's score field: keying the body's copies too would
	// make two elements claim one key.
	expect(counts.has("firstName")).toBe(false);
	expect(counts.has("score")).toBe(false);
});

test("a value whose sheet label is worded differently carries the column's key under its own label", () => {
	const { container } = renderAs("board", () => (
		<PersonDetail isOpen={isShown} person={fullPerson()} />
	));
	/** The label of the PropertyRow holding the keyed value. */
	function labelOf(key: string): string | null | undefined {
		let element: Element | null = keyedValue(container, key);
		while (element && !element.previousElementSibling)
			element = element.parentElement;
		return element?.previousElementSibling?.textContent;
	}
	expect(keyedValue(container, "vertical")).toHaveTextContent("AI / ML");
	// The sheet keeps its own wording; the columns say "Vertical", "Date"
	// and "Time remaining".
	expect(labelOf("vertical")).toContain("Verticals");
	expect(labelOf("createdAt")).toContain("Applied");
	expect(labelOf("timeRemaining")).toContain("Access until");
});

test("edit mode keys its editors like the read-only view and leaves the name to the title", () => {
	const { container } = renderAs("board", () => (
		<PersonDetail isOpen={isShown} person={fullPerson()} editing />
	));
	const counts = keyCounts(container);
	for (const key of [
		"description",
		"email",
		"fundingStage",
		"notes",
		"pastBuilt",
		"phone",
		"productStage",
		"referral",
		"ventureName",
		"whyJoin",
	])
		expect(counts.get(key)).toBe(1);
	expect(counts.has("firstName")).toBe(false);
	expect(counts.has("lastName")).toBe(false);
	// The visible labels are unchanged.
	expect(
		screen.getByText("First name", { ignore: VISUALLY_HIDDEN })
	).toBeInTheDocument();
	expect(
		screen.getByText("Venture", { ignore: VISUALLY_HIDDEN })
	).toBeInTheDocument();
});

test("no keyed value is rendered inside a collapsed section", () => {
	// The Log section starts closed and is lazily mounted: nothing in it can pair, so
	// every keyed value must sit in a section that is open.
	const { container } = renderAs("board", () => (
		<PersonDetail isOpen={isShown} person={fullPerson()} />
	));
	const keyed = keyedIn(container);
	expect(keyed.length).toBeGreaterThan(0);
	for (const element of keyed)
		expect(
			element
				.closest('[data-scope="accordion"][data-part="item"]')
				?.getAttribute("data-state")
		).toBe("open");
});

/** The detail inside its sheet, with a second sheet the test opens over it
 *  and the peek toggle, as the roster renders it. */
/** The Log section's rows open links through the shell's opener, which this
 *  sheet is rendered without; a no-op stands in for it. */
const noopLink: OpenLink = { open: () => {}, warm: () => {} };

function renderSectionKeys(options?: {
	editing?: boolean;
	role?: "board" | "member";
}) {
	const [isOpen, setOpen] = createSignal(true);
	const [isCovered, setCovered] = createSignal(false);
	renderAs(options?.role ?? "board", () => (
		<OpenLinkContext.Provider value={noopLink}>
			<ShortcutPeekProvider>
				<ShortcutPeekButton />
				<Sheet.Root open={isOpen()} onOpenChange={() => {}}>
					<Sheet.Header>
						<Sheet.Title>Person</Sheet.Title>
					</Sheet.Header>
					<PersonDetail
						isOpen={isOpen}
						person={person({ status: ACTIVE_MEMBER })}
						editing={options?.editing}
					/>
				</Sheet.Root>
				<Sheet.Root open={isCovered()} onOpenChange={() => {}}>
					<Sheet.Header>
						<Sheet.Title>Covering sheet</Sheet.Title>
					</Sheet.Header>
				</Sheet.Root>
			</ShortcutPeekProvider>
		</OpenLinkContext.Provider>
	));
	return { setOpen, setCovered };
}

function statusExpanded(): string | null {
	return screen
		.getByRole("button", { name: /Status/, hidden: true })
		.getAttribute("aria-expanded");
}

test("S toggles Status while the sheet is open, wherever focus is", () => {
	renderSectionKeys();
	fireEvent.keyDown(document.body, { key: "s" });
	expect(statusExpanded()).toBe("false");
	fireEvent.keyDown(document.body, { key: "s" });
	expect(statusExpanded()).toBe("true");
});

function historyExpanded(): string | null {
	return screen
		.getByRole("button", { name: /^Log/, hidden: true })
		.getAttribute("aria-expanded");
}

test("H opens the Log section for a board viewer, who can read the log", () => {
	renderSectionKeys();
	fireEvent.keyDown(document.body, { key: "h" });
	expect(historyExpanded()).toBe("true");
});

test("H is not bound for a member: no Log section renders, and H opens nothing", () => {
	renderSectionKeys({ role: "member" });
	fireEvent.keyDown(document.body, { key: "h" });
	expect(
		screen.queryByRole("button", { name: /^Log/, hidden: true })
	).toBeNull();
});

test("a held section key toggles once", () => {
	renderSectionKeys();
	fireEvent.keyDown(document.body, { key: "s" });
	fireEvent.keyDown(document.body, { key: "s", repeat: true });
	expect(statusExpanded()).toBe("false");
});

test("typing the letter into a field does not toggle a section", () => {
	renderSectionKeys({ editing: true });
	const field = screen.getAllByRole("textbox", { hidden: true })[0];
	field.focus();
	fireEvent.keyDown(field, { key: "s" });
	expect(statusExpanded()).toBe("true");
});

test("the section keys are quiet under an overlay, and answer again once it closes", async () => {
	const { setCovered } = renderSectionKeys();
	setCovered(true);
	fireEvent.keyDown(document.body, { key: "s" });
	expect(statusExpanded()).toBe("true");
	setCovered(false);
	await waitFor(() => {
		fireEvent.keyDown(document.body, { key: "s" });
		expect(statusExpanded()).toBe("false");
	});
});

test("the section keys are quiet once the sheet has closed", () => {
	const { setOpen } = renderSectionKeys();
	setOpen(false);
	fireEvent.keyDown(document.body, { key: "s" });
	expect(statusExpanded()).toBe("true");
});

test("the section chips show while peeking, and hide under an overlay", async () => {
	const { setCovered } = renderSectionKeys();
	const status = screen.getByRole("button", { name: /Status/ });
	expect(status.querySelector("kbd")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: /shortcut/i }));
	expect(status.querySelector("kbd")).not.toBeNull();
	setCovered(true);
	await waitFor(() => {
		expect(status.querySelector("kbd")).toBeNull();
	});
});

test("N opens Notes and puts the cursor in the composer; a second press keeps Notes open", async () => {
	renderSectionKeys();
	const notes = screen.getByRole("button", { name: /Notes/ });
	fireEvent.keyDown(document.body, { key: "n" });
	await waitFor(() => {
		expect(document.activeElement).toBe(
			screen.getByRole("textbox", { name: "Add a note" })
		);
	});
	expect(notes).toHaveAttribute("aria-expanded", "true");
	fireEvent.keyDown(document.body, { key: "n" });
	expect(notes).toHaveAttribute("aria-expanded", "true");
});

/** Every render here is a board: the Log section is board-only. */

test("Log is a board section: a member sees no Log section at all", () => {
	renderAs("member", () => (
		<PersonDetail
			isOpen={isShown}
			person={person({ status: ACTIVE_MEMBER })}
		/>
	));
	expect(screen.queryByRole("button", { name: /^Log/ })).toBeNull();
});
