// @vitest-environment happy-dom
import "@testing-library/jest-dom/vitest";
import {
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@solidjs/testing-library";
import { afterEach, expect, test, vi } from "vitest";

import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { createEntitySelection } from "../../../shared/entity/createEntitySelection.ts";
import { OpenLinkContext } from "../../../shared/entity/openLink.tsx";

afterEach(cleanup);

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
		pending: () => false,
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

import { ChatTab } from "./ChatTab.tsx";
import { openPanel, renderWithSelection } from "./testSelection.tsx";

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

function renderTab(rows: Suggestion[]) {
	return renderWithSelection(() => {
		const selection = createEntitySelection<Suggestion>({
			rows: () => rows,
			param: "suggestion",
		});
		return <ChatTab suggestions={() => rows} selection={selection} />;
	});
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
