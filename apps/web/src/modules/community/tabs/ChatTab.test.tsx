// @vitest-environment happy-dom
import "@testing-library/jest-dom/vitest";
import {
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, expect, test, vi } from "vitest";

import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { createEntitySelection } from "../../../shared/entity/createEntitySelection.ts";
import { OpenLinkContext } from "../../../shared/entity/openLink.tsx";

afterEach(cleanup);

const saving = vi.hoisted(() => ({
	isSaving: (): boolean => false,
}));
const didReject = vi.fn(() => Promise.resolve(true));
const didRemove = vi.fn(() => Promise.resolve(true));
vi.mock("../../../shared/chatSuggestions/useSuggestionActions.ts", () => ({
	useSuggestionActions: () => ({
		approveEvent: vi.fn(),
		approve: vi.fn(),
		markDone: vi.fn(),
		reject: didReject,
		remove: didRemove,
		error: () => null,
		pending: () => saving.isSaving(),
	}),
}));

// The opinion sheet asks for the WhatsApp invite; no Convex provider runs here.
vi.mock("../../../shared/data/useQuery.ts", () => ({
	useQuery: () => ({
		data: () => null,
		error: () => null,
		isLoading: () => false,
	}),
}));

import { createLeaveGuards, LeaveGuards } from "../../../shared/leaveGuards.ts";
import { OpenLinkProvider } from "../../../shell/entity/OpenLinkProvider.tsx";

import { ChatTab } from "./ChatTab.tsx";
import { openPanel, renderWithSelection } from "./testSelection.tsx";

const [isSaving, setSaving] = createSignal(false);
saving.isSaving = isSaving;
afterEach(() => {
	setSaving(false);
});

type Suggestion = Doc<"chatSuggestions">;

function opinion(
	id: string,
	title: string,
	confidence: number,
	status: Suggestion["status"] = "pending"
): Suggestion {
	return {
		_id: id as Id<"chatSuggestions">,
		_creationTime: 0,
		sourceKey: id,
		kind: "opinion",
		status,
		payload: { kind: "opinion", opinion: { title } },
		citedMessages: [],
		confidence,
		firstSeenAt: 1_000,
	} as unknown as Suggestion;
}

function event(id: string, name: string, firstSeenAt: number): Suggestion {
	return {
		_id: id as Id<"chatSuggestions">,
		_creationTime: 0,
		sourceKey: id,
		kind: "event",
		status: "pending",
		payload: {
			kind: "event",
			event: { eventKind: "new", name },
		},
		citedMessages: [],
		confidence: 0.5,
		firstSeenAt,
	} as unknown as Suggestion;
}

function congrats(id: string, status: Suggestion["status"]): Suggestion {
	return {
		_id: id as Id<"chatSuggestions">,
		_creationTime: 0,
		sourceKey: id,
		kind: "congrats",
		status,
		payload: {
			kind: "congrats",
			congrats: {
				founderName: "Ada",
				milestoneType: "Funding",
				quote: "We raised",
			},
		},
		citedMessages: [],
		confidence: 0.9,
		firstSeenAt: 2_000,
	} as unknown as Suggestion;
}

function renderLiveTab(rows: () => Suggestion[]) {
	return renderWithSelection(() => {
		const selection = createEntitySelection<Suggestion>({
			rows,
			param: "suggestion",
		});
		return (
			<LeaveGuards.Provider value={createLeaveGuards()}>
				<OpenLinkProvider>
					<ChatTab suggestions={rows} selection={selection} />
				</OpenLinkProvider>
			</LeaveGuards.Provider>
		);
	});
}

function renderTab(rows: Suggestion[]) {
	return renderLiveTab(() => rows);
}

test("lists one row per suggestion with what was said, small print and who, pending first", async () => {
	renderTab([
		congrats("c1", "approved"),
		opinion("o1", "Fewer meetings", 0.7),
		event("e1", "Demo night", 5_000),
	]);
	await screen.findByText("Demo night");
	expect(screen.getByText("Fewer meetings")).toBeInTheDocument();
	expect(screen.getByText("We raised")).toBeInTheDocument();
	expect(screen.getByText("Funding")).toBeInTheDocument();
	expect(screen.getByText("No date")).toBeInTheDocument();
	expect(screen.queryByText("70%")).toBeNull();
	expect(screen.getByText("Event")).toBeInTheDocument();
	const texts = document.body.textContent;
	expect(texts.indexOf("Pending")).toBeLessThan(texts.indexOf("Approved"));
	expect(texts.indexOf("Demo night")).toBeLessThan(
		texts.indexOf("We raised")
	);
});

function said(messageId: string, senderName: string, senderId?: string) {
	return { messageId, sentAt: 0, senderName, text: "Hi", senderId };
}

test("From opens the person the number matched, and names or counts the rest", async () => {
	const open = vi.fn();
	const rows = [
		{
			...congrats("c1", "pending"),
			citedMessages: [said("m1", "Ada", "p1")],
		},
		{ ...event("e1", "Demo night", 1), citedMessages: [said("m2", "Bo")] },
		{ ...event("e2", "Quiet night", 1), citedMessages: [said("m5", "")] },
		{
			...opinion("o1", "Fewer meetings", 0.7),
			citedMessages: [said("m3", "Ada", "p1"), said("m4", "Bo")],
		},
	] as Suggestion[];
	const { url } = renderWithSelection(() => {
		const selection = createEntitySelection<Suggestion>({
			rows: () => rows,
			param: "suggestion",
		});
		return (
			<OpenLinkContext.Provider value={{ open, warm: vi.fn() }}>
				<ChatTab suggestions={() => rows} selection={selection} />
			</OpenLinkContext.Provider>
		);
	});
	fireEvent.click(await screen.findByRole("link", { name: "Ada" }));
	expect(open).toHaveBeenCalledWith("/community?person=p1");
	expect(url()).not.toContain("suggestion=");
	expect(screen.getByText("Bo")).toBeInTheDocument();
	expect(screen.getByText("Unknown sender")).toBeInTheDocument();
	expect(screen.getByText("2 people")).toBeInTheDocument();
});

test("within a group, opinions are ranked by confidence", async () => {
	renderTab([opinion("o1", "Low one", 0.3), opinion("o2", "High one", 0.9)]);
	await screen.findByText("High one");
	const texts = document.body.textContent;
	expect(texts.indexOf("High one")).toBeLessThan(texts.indexOf("Low one"));
});

test("a click on a row opens its sheet and puts the id in the URL", async () => {
	const { url } = renderTab([opinion("o1", "Fewer meetings", 0.7)]);
	fireEvent.click(await screen.findByText("Fewer meetings"));
	await waitFor(() => {
		expect(url()).toContain("suggestion=o1");
	});
	await waitFor(() => {
		expect(openPanel()).not.toBeNull();
	});
});

test("a pending row can be rejected, and has no Approve or Delete", async () => {
	didReject.mockClear();
	renderTab([opinion("o1", "Fewer meetings", 0.7)]);
	await screen.findByText("Fewer meetings");
	expect(screen.queryByRole("button", { name: /approve/i })).toBeNull();
	expect(screen.queryByRole("button", { name: /delete/i })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Reject" }));
	await waitFor(() => {
		expect(didReject).toHaveBeenCalledWith({ id: "o1" });
	});
});

test("Delete is offered on an approved opinion, not on a done congrats or opinion", async () => {
	renderTab([
		opinion("o1", "Approved one", 0.7, "approved"),
		opinion("o2", "Done one", 0.7, "done"),
		congrats("c1", "done"),
		opinion("o3", "Pending one", 0.7),
	]);
	await screen.findByText("Approved one");
	const deletes = screen.getAllByRole("button", { name: "Delete" });
	expect(deletes).toHaveLength(1);
	const row = deletes[0].closest<HTMLElement>("[role='row']")!;
	expect(within(row).getByText("Approved one")).toBeInTheDocument();
});

test("Delete is offered on an approved congrats, not on an approved event or a pending row", async () => {
	didRemove.mockClear();
	const approvedEvent = {
		...event("e1", "Demo night", 5_000),
		status: "approved",
	} as Suggestion;
	renderTab([
		congrats("c1", "approved"),
		approvedEvent,
		opinion("o1", "Fewer meetings", 0.7),
	]);
	await screen.findByText("We raised");
	const deletes = screen.getAllByRole("button", { name: "Delete" });
	expect(deletes).toHaveLength(1);
	const row = deletes[0].closest<HTMLElement>("[role='row']")!;
	expect(within(row).getByText("We raised")).toBeInTheDocument();
	fireEvent.click(deletes[0]);
	await waitFor(() => {
		expect(didRemove).toHaveBeenCalledWith({ id: "c1" });
	});
});

// A loading button is rendered afresh, so look the buttons up each time.
function busy(): (string | null)[] {
	return screen
		.getAllByRole("button", { name: "Reject" })
		.map((button) => button.getAttribute("aria-busy"));
}

test("each row keeps its own busy state while its reject runs", async () => {
	const settles: ((isRejected: boolean) => void)[] = [];
	didReject.mockImplementation(
		() =>
			new Promise<boolean>((resolve) => {
				settles.push(resolve);
			})
	);
	renderTab([
		opinion("o1", "Fewer meetings", 0.7),
		opinion("o2", "More coffee", 0.6),
	]);
	await screen.findByText("Fewer meetings");
	const [first, second] = screen.getAllByRole("button", { name: "Reject" });
	fireEvent.click(first);
	fireEvent.click(second);
	await waitFor(() => {
		expect(busy()).toEqual(["true", "true"]);
	});
	settles[0](true);
	await waitFor(() => {
		expect(busy()).toEqual([null, "true"]);
	});
	settles[1](true);
	await waitFor(() => {
		expect(busy()).toEqual([null, null]);
	});
	didReject.mockImplementation(() => Promise.resolve(true));
});

/** Three pending opinions, best first, and an approved one below them. */
function renderList() {
	return renderTab([
		opinion("o1", "First", 0.9),
		opinion("o2", "Second", 0.8),
		opinion("o3", "Third", 0.7),
		opinion("o4", "Approved one", 0.9, "approved"),
	]);
}

function panelButton(name: string): HTMLElement {
	const panel = openPanel();
	if (!panel) throw new Error("no sheet is open");
	return within(panel).getByRole("button", { name });
}

function panelLink(name: string): HTMLElement {
	const panel = openPanel();
	if (!panel) throw new Error("no sheet is open");
	return within(panel).getByRole("link", { name });
}

async function openSheetOf(title: string): Promise<void> {
	fireEvent.click(await screen.findByText(title));
	await waitFor(() => {
		expect(openPanel()).not.toBeNull();
	});
}

test("the arrows step through the rows in the order shown, and stop at the ends", async () => {
	const { url } = renderList();
	await openSheetOf("First");
	expect(panelButton("Previous")).toBeDisabled();
	fireEvent.click(panelButton("Next"));
	await waitFor(() => {
		expect(url()).toContain("suggestion=o2");
	});
	fireEvent.click(panelButton("Next"));
	fireEvent.click(panelButton("Next"));
	await waitFor(() => {
		expect(url()).toContain("suggestion=o4");
	});
	expect(panelButton("Next")).toBeDisabled();
	fireEvent.click(panelButton("Previous"));
	await waitFor(() => {
		expect(url()).toContain("suggestion=o3");
	});
});

test("a decision goes on to the next pending suggestion, and closes after the last", async () => {
	const { url } = renderList();
	await openSheetOf("Second");
	fireEvent.click(panelButton("Reject"));
	await waitFor(() => {
		expect(url()).toContain("suggestion=o3");
	});
	expect(openPanel()).not.toBeNull();
	fireEvent.click(panelButton("Reject"));
	await waitFor(() => {
		expect(url()).not.toContain("suggestion=");
	});
});

/** A reject that runs until the test settles it, as `actions.pending` tells. */
function holdReject(): (isDone: boolean) => void {
	const settles: ((isDone: boolean) => void)[] = [];
	didReject.mockImplementationOnce(() => {
		setSaving(true);
		return new Promise<boolean>((resolve) => {
			settles.push((isDone) => {
				setSaving(false);
				resolve(isDone);
			});
		});
	});
	return (isDone) => {
		settles[0](isDone);
	};
}

/** Edits First, rejects it with an answer to come, and presses Close. */
async function closeWhileSaving(): Promise<void> {
	await openSheetOf("First");
	fireEvent.input(title(), { target: { value: "Edited" } });
	fireEvent.click(panelButton("Reject"));
	expect(panelButton("Next")).toBeDisabled();
	fireEvent.click(panelButton("Close"));
	await screen.findByRole("button", { name: "Discard" });
}

test("Close while a decision saves asks; once it is saved the question goes and the next one shows", async () => {
	const settle = holdReject();
	const { url } = renderList();
	await closeWhileSaving();
	settle(true);
	await waitFor(() => {
		expect(url()).toContain("suggestion=o2");
	});
	await waitFor(() => {
		expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
	});
	await waitFor(() => {
		expect(title()).toHaveValue("Second");
	});
});

test("Close while a decision saves asks; when it fails the edits are still there", async () => {
	const settle = holdReject();
	renderList();
	await closeWhileSaving();
	settle(false);
	fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
	await waitFor(() => {
		expect(panelButton("Next")).toBeEnabled();
	});
	expect(title()).toHaveValue("Edited");
});

test("a slow decision on one suggestion leaves the edits of another guarded", async () => {
	const settle = holdReject();
	const { url } = renderList();
	await openSheetOf("First");
	fireEvent.click(panelButton("Reject"));
	fireEvent.click(panelButton("Close"));
	await waitFor(() => {
		expect(url()).not.toContain("suggestion=");
	});
	await openSheetOf("Second");
	fireEvent.input(title(), { target: { value: "Edited" } });
	settle(true);
	await new Promise((resolve) => {
		setTimeout(resolve, 20);
	});
	expect(url()).toContain("suggestion=o2");
	fireEvent.click(panelButton("Close"));
	expect(
		await screen.findByRole("button", { name: "Discard" })
	).toBeInTheDocument();
});

test("a decision that fails keeps the suggestion and still guards the edits", async () => {
	const settle = holdReject();
	const { url } = renderList();
	await openSheetOf("First");
	fireEvent.input(title(), { target: { value: "Edited" } });
	fireEvent.click(panelButton("Reject"));
	settle(false);
	await waitFor(() => {
		expect(panelButton("Next")).toBeEnabled();
	});
	expect(url()).toContain("suggestion=o1");
	fireEvent.click(panelButton("Next"));
	expect(
		await screen.findByRole("button", { name: "Discard" })
	).toBeInTheDocument();
});

test("a decision passes over a suggestion someone else decided meanwhile", async () => {
	const settle = holdReject();
	const [rows, setRows] = createSignal([
		opinion("o1", "First", 0.9),
		opinion("o2", "Second", 0.8),
		opinion("o3", "Third", 0.7),
	]);
	// oxlint-disable-next-line solid-reactivity -- the tab reads the rows live
	const { url } = renderLiveTab(rows);
	await openSheetOf("First");
	fireEvent.click(panelButton("Reject"));
	setRows((current) =>
		current.map((row) =>
			row._id === ("o2" as string) ? { ...row, status: "rejected" } : row
		)
	);
	settle(true);
	await waitFor(() => {
		expect(url()).toContain("suggestion=o3");
	});
});

test("a decision on an edited suggestion goes on to the next without asking", async () => {
	const { url } = renderList();
	await openSheetOf("First");
	fireEvent.input(title(), { target: { value: "Edited" } });
	fireEvent.click(panelButton("Reject"));
	await waitFor(() => {
		expect(url()).toContain("suggestion=o2");
	});
	await waitFor(() => {
		expect(title()).toHaveValue("Second");
	});
	expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
});

test("the last decision closes an edited suggestion without asking", async () => {
	const { url } = renderTab([opinion("o1", "First", 0.9)]);
	await openSheetOf("First");
	fireEvent.input(title(), { target: { value: "Edited" } });
	fireEvent.click(panelButton("Reject"));
	await waitFor(() => {
		expect(url()).not.toContain("suggestion=");
	});
	expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
});

test("two quick presses of an arrow leave the last suggestion guarded", async () => {
	const { url } = renderTab([
		opinion("o1", "First", 0.9),
		opinion("o2", "Second", 0.8),
	]);
	await openSheetOf("First");
	const next = panelButton("Next");
	document.startViewTransition = ((update: () => Promise<void>) => {
		const done = new Promise<void>((resolve) => {
			setTimeout(() => {
				void Promise.resolve(update()).then(resolve);
			}, 16);
		});
		return { ready: done, finished: done, updateCallbackDone: done };
	}) as never;
	fireEvent.click(next);
	fireEvent.click(next);
	await waitFor(() => {
		expect(url()).toContain("suggestion=o2");
	});
	await new Promise((resolve) => {
		setTimeout(resolve, 60);
	});
	Reflect.deleteProperty(document, "startViewTransition");
	await waitFor(() => {
		expect(title()).toHaveValue("Second");
	});
	fireEvent.input(title(), { target: { value: "Edited" } });
	fireEvent.click(panelButton("Close"));
	expect(
		await screen.findByRole("button", { name: "Discard" })
	).toBeInTheDocument();
});

function title(): HTMLElement {
	return screen.getByRole("textbox", { name: /Title on the slide/ });
}

test("an arrow asks before edits are thrown away; Discard shows the next one", async () => {
	const { url } = renderList();
	await openSheetOf("First");
	fireEvent.input(title(), { target: { value: "Edited" } });
	fireEvent.click(panelButton("Next"));
	fireEvent.click(
		await screen.findByRole("button", { name: "Keep editing" })
	);
	expect(url()).toContain("suggestion=o1");
	expect(title()).toHaveValue("Edited");
	// The sheet comes back in the dialog's place.
	await waitFor(() => {
		expect(panelButton("Next")).toBeEnabled();
	});
	fireEvent.click(panelButton("Next"));
	fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
	await waitFor(() => {
		expect(url()).toContain("suggestion=o2");
	});
	await waitFor(() => {
		expect(title()).toHaveValue("Second");
	});
	await waitFor(() => {
		expect(panelButton("Next")).toBeEnabled();
	});
});

/** One suggestion, from someone in the app. */
function renderFromAda() {
	return renderTab([
		{
			...opinion("o1", "First", 0.9),
			citedMessages: [said("m1", "Ada", "p1")],
		} as unknown as Suggestion,
	]);
}

test("a name in the list opens the person over the chat tab", async () => {
	const { url } = renderFromAda();
	fireEvent.click(await screen.findByRole("link", { name: "Ada" }));
	await waitFor(() => {
		expect(url()).toBe("?open=person%3Ap1");
	});
});

test("a name in an edited suggestion opens the person over it without asking", async () => {
	const { url } = renderFromAda();
	await openSheetOf("First");
	fireEvent.input(
		await screen.findByRole("textbox", { name: /Title on the slide/ }),
		{ target: { value: "Edited" } }
	);
	fireEvent.click(panelLink("Ada"));
	await waitFor(() => {
		expect(url()).toBe("?suggestion=o1&open=person%3Ap1");
	});
	expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
	expect(title()).toHaveValue("Edited");
});
