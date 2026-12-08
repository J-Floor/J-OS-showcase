// @vitest-environment happy-dom
import { MemoryRouter, Route, createMemoryHistory } from "@solidjs/router";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import { getFunctionName } from "convex/server";
import { createSignal } from "solid-js";
import { afterEach, expect, test, vi } from "vitest";

afterEach(cleanup);

const queryState = vi.hoisted(() => ({
	pending: (): unknown[] | undefined => [],
	ran: [] as string[],
}));
vi.mock("convex-solidjs", () => ({
	useQuery: (query: never) => {
		const name = getFunctionName(query);
		queryState.ran.push(name);
		return {
			data: () =>
				name === "chatSuggestions:listPendingEvents"
					? queryState.pending()
					: [],
			error: () => {},
			isLoading: () => false,
		};
	},
	useMutation: () => ({ mutateAsync: vi.fn() }),
}));

import { formatZoned } from "../../../convex/lib/time.ts";
import { AbilityProvider, type Role } from "../../lib/ability.tsx";

import { EventsPage } from "./EventsPage.tsx";

const START = "2026-10-01T20:00:00+02:00[Europe/Zurich]";

function suggestion(
	id: string,
	name: string,
	event: Record<string, unknown> = {}
) {
	return {
		_id: id,
		_creationTime: 0,
		kind: "event",
		status: "pending",
		payload: {
			kind: "event",
			event: {
				name,
				eventKind: "new",
				startsAtLocal: START,
				dateAgreed: true,
				timeGuessed: false,
				...event,
			},
		},
	};
}

const [pending, setPending] = createSignal<unknown[] | undefined>([]);
queryState.pending = pending;

afterEach(() => {
	setPending([]);
	queryState.ran.length = 0;
});

function renderAs(
	role: Role,
	history?: ReturnType<typeof createMemoryHistory>
) {
	return render(() => (
		<MemoryRouter {...(history !== undefined && { history })}>
			<Route
				path="*"
				component={() => (
					<AbilityProvider role={role}>
						<EventsPage />
					</AbilityProvider>
				)}
			/>
		</MemoryRouter>
	));
}

test("a board member sees the pending suggestions above the events table", () => {
	setPending([
		suggestion("s1", "Rooftop Beers", { dateAgreed: false }),
		suggestion("s2", "Quiet Brunch", { startsAtLocal: undefined }),
	]);
	renderAs("board");
	expect(screen.getByText("Suggested")).toBeInTheDocument();
	expect(screen.getByText("Rooftop Beers")).toBeInTheDocument();
	expect(screen.getByText("Quiet Brunch")).toBeInTheDocument();
	expect(screen.getByText("No date")).toBeInTheDocument();
	expect(screen.getAllByText("Check date")).toHaveLength(1);
});

test("a member sees no Suggested block and the query does not run", () => {
	setPending([suggestion("s1", "Rooftop Beers")]);
	renderAs("member");
	expect(screen.queryByText("Suggested")).toBeNull();
	expect(queryState.ran).not.toContain("chatSuggestions:listPendingEvents");
});

test("no block when there are no pending suggestions", () => {
	renderAs("board");
	expect(screen.queryByText("Suggested")).toBeNull();
});

test("badges show change, cancellation and check time", () => {
	setPending([
		suggestion("s1", "Moved Beers", { eventKind: "change" }),
		suggestion("s2", "Dropped Brunch", { eventKind: "cancel" }),
		suggestion("s3", "Late Movie", { timeGuessed: true }),
	]);
	renderAs("board");
	expect(screen.getAllByText("Change to an event")).toHaveLength(1);
	expect(screen.getAllByText("Cancellation")).toHaveLength(1);
	expect(screen.getAllByText("Check time")).toHaveLength(1);
	expect(screen.queryByText("Check date")).toBeNull();
});

test("a row with a start shows it formatted", () => {
	setPending([suggestion("s1", "Rooftop Beers")]);
	renderAs("board");
	expect(screen.getByText(formatZoned(START))).toBeInTheDocument();
	expect(screen.queryByText("No date")).toBeNull();
});

test("clicking a row opens the review sheet and sets ?suggestion; both clear when the row goes", async () => {
	setPending([suggestion("s1", "Rooftop Beers")]);
	const history = createMemoryHistory();
	history.set({ value: "/events", scroll: false, replace: true });
	renderAs("board", history);
	fireEvent.click(screen.getByText("Rooftop Beers"));
	await waitFor(() => {
		expect(screen.getByRole("dialog")).toBeInTheDocument();
	});
	expect(history.get()).toContain("suggestion=s1");
	setPending([]);
	await waitFor(() => {
		expect(screen.queryByRole("dialog")).toBeNull();
	});
	expect(history.get()).not.toContain("suggestion=");
});
