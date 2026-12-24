// @vitest-environment happy-dom
import { createMemoryHistory, MemoryRouter, Route } from "@solidjs/router";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import type { FunctionReturnType } from "convex/server";
import { createSignal } from "solid-js";
import { afterEach, expect, expectTypeOf, test, vi } from "vitest";

import type { api } from "../../../convex/_generated/api";

const mutateAsync = vi.fn<
	(args: unknown) => Promise<{ status: "pending" | "no-event" | "ended" }>
>(() => Promise.resolve({ status: "pending" }));
const checkInMutateAsync = vi.fn(() => Promise.resolve({ ok: true }));

// Switchable event-query data for the useQuery() mock below — set per-test
// before rendering. Defaults to a live (not-ended) event.
let eventData: {
	name: string;
	startsAt: number;
	endsAt: number;
	ended?: boolean;
} = { name: "Hack Night", startsAt: 0, endsAt: 0 };

vi.mock("convex-solidjs", () => ({
	useQuery: () => ({
		data: () => eventData,
		error: () => {},
		isLoading: () => false,
	}),
	useAction: () => ({ mutateAsync }),
	useMutation: () => ({ mutateAsync: checkInMutateAsync }),
}));

// Switchable session for the useSession() mock below — set per-test, before
// or after rendering. Defaults to signed-out.
type SessionState = {
	data: { user: { name: string } } | null;
	isPending: boolean;
};
const [currentSession, setSession] = createSignal<SessionState>({
	data: null,
	isPending: false,
});

vi.mock("../../lib/auth.ts", () => ({
	authClient: { useSession: () => currentSession },
}));

import type { RegisterOutcome } from "./registration.ts";
import { VisitorRegister } from "./VisitorRegister.tsx";

afterEach(() => {
	cleanup();
	setSession({ data: null, isPending: false });
	eventData = { name: "Hack Night", startsAt: 0, endsAt: 0 };
	checkInMutateAsync.mockClear();
	checkInMutateAsync.mockImplementation(() => Promise.resolve({ ok: true }));
	mutateAsync.mockClear();
	mutateAsync.mockImplementation(() =>
		Promise.resolve({ status: "pending" })
	);
	delete window.turnstile;
	// The loader keeps one script for the whole page. A failed load makes it
	// forget the script, so the next test starts with its own.
	for (const script of document.head.querySelectorAll("script")) {
		script.dispatchEvent(new Event("error"));
		script.remove();
	}
});

const TURNSTILE_SCRIPT =
	"https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

/** The real loader renders a widget only after the script's load event. */
function loadTurnstileScript() {
	document.head
		.querySelector(`script[src="${TURNSTILE_SCRIPT}"]`)
		?.dispatchEvent(new Event("load"));
}

function answerTurnstile(answer: (options: TurnstileRenderOptions) => void) {
	window.turnstile = {
		render: (_container, options) => {
			queueMicrotask(() => {
				answer(options);
			});
			return "widget-1";
		},
		remove: () => null,
		reset: () => null,
	};
}

function renderAtPath(path: string) {
	const history = createMemoryHistory();
	history.set({ value: path, scroll: false, replace: true });
	const page = render(() => (
		<MemoryRouter history={history}>
			<Route path="*" component={() => <VisitorRegister />} />
		</MemoryRouter>
	));
	loadTurnstileScript();
	return page;
}

test("renders the event name and the first/last/email fields", () => {
	renderAtPath("/visitor?event=ev1");
	expect(screen.getAllByText(/Hack Night/)[0]).toBeInTheDocument();
	expect(screen.getByLabelText("First name")).toBeInTheDocument();
	expect(screen.getByLabelText("Last name")).toBeInTheDocument();
	expect(screen.getByLabelText("Email")).toBeInTheDocument();
});

test("shows an error and no form when the ?event param is missing", () => {
	renderAtPath("/visitor");
	expect(screen.getByText(/missing its event/i)).toBeInTheDocument();
	expect(screen.queryByLabelText("First name")).not.toBeInTheDocument();
	expect(screen.queryByLabelText("Email")).not.toBeInTheDocument();
});

test("a signed-in entitled member is checked in automatically, not shown the form", async () => {
	setSession({ data: { user: { name: "Mia Chen" } }, isPending: false });
	renderAtPath("/visitor?event=ev1");

	expect(
		await screen.findByText(/checked in as Mia Chen/i)
	).toBeInTheDocument();
	expect(screen.queryByLabelText("First name")).not.toBeInTheDocument();
	expect(checkInMutateAsync).toHaveBeenCalledTimes(1);
	expect(checkInMutateAsync).toHaveBeenCalledWith({ eventId: "ev1" });
});

test("a signed-out visitor is not checked in and sees the form", () => {
	setSession({ data: null, isPending: false });
	renderAtPath("/visitor?event=ev1");

	expect(screen.getByLabelText("First name")).toBeInTheDocument();
	expect(checkInMutateAsync).not.toHaveBeenCalled();
});

test("falls through to the form when checkInToEvent rejects (not entitled)", async () => {
	checkInMutateAsync.mockImplementation(() =>
		Promise.reject(new Error("Not entitled"))
	);
	setSession({ data: { user: { name: "Mia Chen" } }, isPending: false });
	renderAtPath("/visitor?event=ev1");

	expect(await screen.findByLabelText("First name")).toBeInTheDocument();
	expect(screen.queryByText(/checked in as/i)).not.toBeInTheDocument();
});

test("shows an ended state and no form when the event has ended", () => {
	eventData = { name: "Hack Night", startsAt: 0, endsAt: 0, ended: true };
	renderAtPath("/visitor?event=ev1");

	expect(screen.getByText(/this event has ended/i)).toBeInTheDocument();
	expect(screen.queryByLabelText("First name")).not.toBeInTheDocument();
});

test("a failed Turnstile check shows the message and keeps the answers, and registers nothing", async () => {
	answerTurnstile((options) => {
		options["error-callback"]("110200");
	});
	renderAtPath("/visitor?event=ev1");

	fireEvent.input(screen.getByLabelText("First name"), {
		target: { value: "Ada" },
	});
	fireEvent.input(screen.getByLabelText("Last name"), {
		target: { value: "Lovelace" },
	});
	fireEvent.input(screen.getByLabelText("Email"), {
		target: { value: "ada@example.com" },
	});
	fireEvent.click(screen.getByRole("button", { name: /get the wi-fi/i }));

	expect(
		await screen.findByText(
			"Something went wrong registering. Please try again."
		)
	).toBeInTheDocument();
	expect(mutateAsync).not.toHaveBeenCalled();
	expect(screen.getByLabelText("First name")).toHaveValue("Ada");
	expect(screen.getByLabelText("Email")).toHaveValue("ada@example.com");
});

test('shows an ended state after registerVisitor returns status "ended"', async () => {
	answerTurnstile((options) => {
		options.callback("token");
	});
	mutateAsync.mockResolvedValueOnce({ status: "ended" });
	renderAtPath("/visitor?event=ev1");

	fireEvent.input(screen.getByLabelText("First name"), {
		target: { value: "Ada" },
	});
	fireEvent.input(screen.getByLabelText("Last name"), {
		target: { value: "Lovelace" },
	});
	fireEvent.input(screen.getByLabelText("Email"), {
		target: { value: "ada@example.com" },
	});
	fireEvent.click(screen.getByRole("button", { name: /get the wi-fi/i }));

	expect(
		await screen.findByText(/this event has ended/i)
	).toBeInTheDocument();
});

test("links the privacy notice under the register button", () => {
	renderAtPath("/visitor?event=ev1");

	const link = screen.getByRole("link", { name: "Privacy notice" });
	expect(link).toHaveAttribute("href", "/privacy");
	expect(link.closest("p")).toHaveTextContent(
		"How we handle your data: Privacy notice"
	);
});

test("RegisterOutcome is registerVisitor's status", () => {
	expectTypeOf<RegisterOutcome>().toEqualTypeOf<
		FunctionReturnType<typeof api.visitors.registerVisitor>["status"]
	>();
});

test("focus renders one widget, and a submit before its token waits for it, then sends it", async () => {
	let renderedOptions: TurnstileRenderOptions | undefined;
	const fake = {
		render: vi.fn(
			(_container: HTMLElement, options: TurnstileRenderOptions) => {
				renderedOptions = options;
				return "widget-1";
			}
		),
		remove: vi.fn(() => null),
		reset: vi.fn(() => null),
	};
	window.turnstile = fake;
	renderAtPath("/visitor?event=ev1");
	const form = screen
		.getByRole("button", { name: /get the wi-fi/i })
		.closest("form");
	fireEvent.focusIn(form!);
	fireEvent.focusIn(form!);
	await waitFor(() => {
		expect(fake.render).toHaveBeenCalledTimes(1);
	});

	fireEvent.input(screen.getByLabelText("First name"), {
		target: { value: "Ada" },
	});
	fireEvent.input(screen.getByLabelText("Last name"), {
		target: { value: "Lovelace" },
	});
	fireEvent.input(screen.getByLabelText("Email"), {
		target: { value: "ada@example.com" },
	});
	fireEvent.click(screen.getByRole("button", { name: /get the wi-fi/i }));
	await new Promise((resolve) => {
		setTimeout(resolve, 0);
	});
	expect(mutateAsync).not.toHaveBeenCalled();

	if (!renderedOptions) throw new Error("no widget rendered");
	renderedOptions.callback("token-visitor");
	await waitFor(() => {
		expect(mutateAsync).toHaveBeenCalledWith(
			expect.objectContaining({ token: "token-visitor" })
		);
	});
	expect(fake.render).toHaveBeenCalledTimes(1);
});

test("an empty name shows one error line, and both name fields point to it", () => {
	renderAtPath("/visitor?event=ev1");

	fireEvent.input(screen.getByLabelText("First name"), {
		target: { value: "Ada" },
	});
	fireEvent.click(screen.getByRole("button", { name: /get the wi-fi/i }));

	const line = screen.getByText("Write your first and last name.");
	expect(screen.getAllByText("Write your first and last name.")).toHaveLength(
		1
	);
	expect(screen.getByLabelText("Last name")).toHaveAttribute(
		"aria-invalid",
		"true"
	);
	expect(screen.getByLabelText("Last name")).toHaveAttribute(
		"aria-describedby",
		line.id
	);
	expect(screen.getByLabelText("Email")).toHaveAttribute(
		"aria-invalid",
		"true"
	);
});

test("a sent registration turns the badge; Change it goes back with every answer kept", async () => {
	answerTurnstile((options) => {
		options.callback("token");
	});
	renderAtPath("/visitor?event=ev1");

	fireEvent.input(screen.getByLabelText("First name"), {
		target: { value: "Ada" },
	});
	fireEvent.input(screen.getByLabelText("Last name"), {
		target: { value: "Lovelace" },
	});
	fireEvent.input(screen.getByLabelText("Email"), {
		target: { value: "ada@example.com" },
	});
	fireEvent.click(screen.getByRole("button", { name: /get the wi-fi/i }));

	expect(
		await screen.findByRole("heading", { name: "Check your email" })
	).toBeInTheDocument();
	expect(screen.getByText("ada@example.com")).toBeInTheDocument();

	fireEvent.click(
		screen.getByRole("button", { name: "Wrong address? Change it" })
	);
	await waitFor(() => {
		expect(screen.getByLabelText("Email")).toHaveValue("ada@example.com");
	});
	expect(screen.getByLabelText("First name")).toHaveValue("Ada");
	expect(screen.getByLabelText("Last name")).toHaveValue("Lovelace");
});

test("an ended event keeps the way back to J floor under the badge", () => {
	eventData = { name: "Hack Night", startsAt: 0, endsAt: 0, ended: true };
	renderAtPath("/visitor?event=ev1");

	expect(screen.getByText("Want to come back?")).toBeInTheDocument();
	expect(
		screen.getByRole("link", { name: "See what J floor is" })
	).toHaveAttribute("href", "https://thejfloor.com");
});

test("a session refetch, as when coming back from the mail app, keeps the sent side and the form's fields", async () => {
	answerTurnstile((options) => {
		options.callback("token");
	});
	renderAtPath("/visitor?event=ev1");
	const firstName = screen.getByLabelText("First name");
	fireEvent.input(firstName, { target: { value: "Ada" } });
	setSession({ data: null, isPending: true });
	expect(screen.getByLabelText("First name")).toBe(firstName);

	setSession({ data: null, isPending: false });
	fireEvent.input(screen.getByLabelText("Last name"), {
		target: { value: "Lovelace" },
	});
	fireEvent.input(screen.getByLabelText("Email"), {
		target: { value: "ada@example.com" },
	});
	fireEvent.click(screen.getByRole("button", { name: /get the wi-fi/i }));
	const change = screen.getByText(/change it/i);
	await waitFor(() => {
		expect(change.closest("[inert]")).toBeNull();
	});

	setSession({ data: null, isPending: true });
	expect(screen.getByLabelText("First name")).toBe(firstName);
	expect(change.closest("[inert]")).toBeNull();
	expect(screen.queryByText("Loading…")).not.toBeInTheDocument();
});

test("a member whose session is still loading never sees the form", () => {
	setSession({ data: null, isPending: true });
	renderAtPath("/visitor?event=ev1");
	expect(screen.getByText("Loading…")).toBeInTheDocument();
	expect(screen.queryByLabelText("First name")).not.toBeInTheDocument();
});

test("two quick submits register once", async () => {
	answerTurnstile((options) => {
		options.callback("token");
	});
	renderAtPath("/visitor?event=ev1");
	for (const [label, value] of [
		["First name", "Ada"],
		["Last name", "Lovelace"],
		["Email", "ada@example.com"],
	]) {
		fireEvent.input(screen.getByLabelText(label), { target: { value } });
	}
	const band = screen.getByRole("button", { name: /get the wi-fi/i });
	fireEvent.click(band);
	fireEvent.click(band);
	const sent = screen.getByText(/check your email/i);
	await waitFor(() => {
		expect(sent.closest("[inert]")).toBeNull();
	});
	expect(mutateAsync).toHaveBeenCalledTimes(1);
});
