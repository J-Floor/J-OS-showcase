// @vitest-environment happy-dom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const mutateAsync = vi.fn();
vi.mock("convex-solidjs", () => ({
	useAction: () => ({ mutateAsync }),
}));

let locationState: {
	firstName?: string;
	lastName?: string;
	email?: string;
} | null = null;
vi.mock("@solidjs/router", () => ({
	useLocation: () => ({ state: locationState }),
}));

// The folding animation is its own module's test. Here it is a button that
// the test presses to say the turn has ended; the props it got are kept.
const folding = vi.hoisted(() => ({
	props: null as null | { sheet: { width: number }; onFolded: () => void },
}));
vi.mock("./letter/FoldingLetter.tsx", () => ({
	FoldingLetter: (props: {
		sheet: { width: number };
		onFolded: () => void;
	}) => {
		folding.props = props;
		const button = document.createElement("button");
		button.type = "button";
		button.textContent = "Finish folding";
		button.addEventListener("click", () => {
			props.onFolded();
		});
		return button;
	},
}));

import { MAX_URL_LENGTH } from "../../../convex/lib/safeUrl.ts";
import {
	EMAIL_MAX,
	NAME_MAX,
	PHONE_MAX,
	REFERRAL_MAX,
	TEXT_MAX,
	VENTURE_NAME_MAX,
} from "../../../convex/lib/validate.ts";
import { verticalOptions } from "../../shared/venture/options.ts";

import { SignUp } from "./SignUp.tsx";

const LINK_LABEL = "Link to something else we should look at (optional)";
const INDUSTRY = /^Industry \/ vertical, required/;
const SENT_HEADING = "Click the button in the email to send your application";

let isReducedMotion = false;
const scrollTo = vi.fn();

beforeEach(() => {
	locationState = null;
	mutateAsync.mockReset();
	mutateAsync.mockResolvedValue({ status: "pending" });
	folding.props = null;
	isReducedMotion = false;
	window.matchMedia = vi.fn((query: string) => ({
		matches: isReducedMotion && query.includes("reduce"),
		media: query,
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
		addListener: vi.fn(),
		removeListener: vi.fn(),
		dispatchEvent: () => false,
		onchange: null,
	}));
	window.scrollTo = scrollTo;
	scrollTo.mockClear();
	answerTurnstile((options) => {
		options.callback("captcha-token");
	});
});

afterEach(() => {
	cleanup();
	delete window.turnstile;
	for (const script of document.head.querySelectorAll("script")) {
		script.remove();
	}
});

const TURNSTILE_SCRIPT =
	"https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

/** A fake window.turnstile that answers each widget on the next tick, as the
 *  real widget does after its challenge. */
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

/** Renders the page, then lets the Turnstile script load: the real loader
 *  renders only after the script's load event. */
function renderSignUp() {
	const page = render(() => <SignUp />);
	document.head
		.querySelector(`script[src="${TURNSTILE_SCRIPT}"]`)
		?.dispatchEvent(new Event("load"));
	return page;
}

function type(label: string, value: string) {
	fireEvent.input(screen.getByLabelText(label), { target: { value } });
}

function chooseStages() {
	fireEvent.change(screen.getByLabelText("Product stage"), {
		target: { value: "prototype" },
	});
	fireEvent.change(screen.getByLabelText("Funding stage"), {
		target: { value: "bootstrapped" },
	});
}

/** Picks one industry by searching for it, the way a reader does. */
async function pickIndustry(search: string, label: string) {
	fireEvent.input(await screen.findByLabelText("Search industries"), {
		target: { value: search },
	});
	fireEvent.click(await screen.findByRole("option", { name: label }));
}

function fillLetter() {
	type("First name", "Ada");
	type("Last name", "Lovelace");
	type("Email", "ada@example.com");
	type("Phone (WhatsApp)", "+41 79 000 00 00");
	type("Venture / project name", "Engine Co");
	type("What is your venture/project about?", "Computers.");
	type("What have you built before?", "An engine.");
	type(
		"Link to your profile (LinkedIn, X, GitHub, or site)",
		"https://example.com"
	);
	type("Why do you want to join J floor?", "To build.");
	chooseStages();
}

/** Opens the industry list and picks AI / ML, then closes it with Escape. */
async function fillIndustry() {
	fireEvent.click(screen.getByRole("button", { name: INDUSTRY }));
	await pickIndustry("AI", "AI / ML");
	fireEvent.keyDown(screen.getByLabelText("Search industries"), {
		key: "Escape",
	});
}

/** The industry list's popover content, which stays mounted once closed. */
function industryList() {
	return document.querySelector<HTMLElement>(
		'[role="dialog"][aria-label="Industry / vertical"]'
	);
}

/** The maxlength a blank carries, read from the input its label names. */
function limit(label: string) {
	return screen.getByLabelText(label).getAttribute("maxlength");
}

function submit() {
	fireEvent.submit(
		screen
			.getByRole("button", { name: /Submit application/ })
			.closest("form")!
	);
}

test("prefills first name, last name, and email from navigation state", () => {
	locationState = {
		firstName: "A",
		lastName: "B",
		email: "a@example.com",
	};

	renderSignUp();

	expect(screen.getByLabelText("First name")).toHaveValue("A");
	expect(screen.getByLabelText("Last name")).toHaveValue("B");
	expect(screen.getByLabelText("Email")).toHaveValue("a@example.com");
});

test("leaves the fields blank and editable when there is no navigation state", () => {
	renderSignUp();

	expect(screen.getByLabelText("First name")).toHaveValue("");
	expect(screen.getByLabelText("Last name")).toHaveValue("");
	expect(screen.getByLabelText("Email")).toHaveValue("");

	type("First name", "Changed");
	expect(screen.getByLabelText("First name")).toHaveValue("Changed");
});

test("the email hint says it is the login, and the team hint says to apply separately", () => {
	renderSignUp();

	expect(
		screen.getByText(
			"Your email will be your J floor login, so pick one you'll keep."
		)
	).toBeInTheDocument();
	expect(
		screen.getByText("Each member should apply separately.")
	).toBeInTheDocument();
});

test("the whole submit flow sends the answers and the captcha token, then says the email explains what to do", async () => {
	renderSignUp();
	fillLetter();
	type("Who referred you? (optional)", "Mary Somerville");
	await fillIndustry();

	submit();

	expect(
		await screen.findByText(
			/Already have access, or an application in review\? The email tells you what to do instead\./
		)
	).toBeInTheDocument();
	expect(mutateAsync).toHaveBeenCalledOnce();
	const aiMl = verticalOptions.find((option) => option.label === "AI / ML");
	expect(mutateAsync).toHaveBeenCalledWith(
		expect.objectContaining({
			firstName: "Ada",
			lastName: "Lovelace",
			email: "ada@example.com",
			phone: "+41 79 000 00 00",
			ventureName: "Engine Co",
			vertical: [aiMl?.value],
			productStage: "prototype",
			fundingStage: "bootstrapped",
			teamSize: 1,
			links: [{ label: "", url: "https://example.com" }],
			referral: "Mary Somerville",
			token: "captcha-token",
		})
	);
});

test("an invalid submit lists each wrong field under its paragraph and moves focus to the first", async () => {
	renderSignUp();

	submit();

	expect(
		await screen.findByText("First name: Required.")
	).toBeInTheDocument();
	expect(screen.getByText("Email: Required.")).toBeInTheDocument();
	expect(
		screen.getByText("Industry / vertical: Pick at least one.")
	).toBeInTheDocument();
	expect(mutateAsync).not.toHaveBeenCalled();
	await waitFor(() => {
		expect(screen.getByLabelText("First name")).toHaveFocus();
	});
});

test("a wrong field is described by the paragraph's list of its problems", async () => {
	renderSignUp();

	submit();
	await screen.findByText("First name: Required.");

	const describedBy = screen
		.getByLabelText("First name")
		.getAttribute("aria-describedby");
	expect(describedBy).not.toBeNull();
	const list = document.getElementById(describedBy!);
	expect(list).toHaveTextContent("First name: Required.");
	expect(screen.getByLabelText("First name")).toHaveAttribute(
		"aria-invalid",
		"true"
	);
});

test("each blank stops at the server's limit for its answer", () => {
	renderSignUp();

	expect(limit("First name")).toBe(String(NAME_MAX));
	expect(limit("Last name")).toBe(String(NAME_MAX));
	expect(limit("Email")).toBe(String(EMAIL_MAX));
	expect(limit("Phone (WhatsApp)")).toBe(String(PHONE_MAX));
	expect(limit("Venture / project name")).toBe(String(VENTURE_NAME_MAX));
	expect(limit("What is your venture/project about?")).toBe(String(TEXT_MAX));
	expect(limit("What have you built before?")).toBe(String(TEXT_MAX));
	expect(limit("Why do you want to join J floor?")).toBe(String(TEXT_MAX));
	expect(limit("Who referred you? (optional)")).toBe(String(REFERRAL_MAX));
	// The server's URL limit (MAX_URL_LENGTH in convex/lib/safeUrl.ts).
	expect(limit("Link to your profile (LinkedIn, X, GitHub, or site)")).toBe(
		String(MAX_URL_LENGTH)
	);
});

test("a refused server call puts focus back on the submit button", async () => {
	mutateAsync.mockRejectedValueOnce(new Error("boom"));
	renderSignUp();
	fillLetter();
	await fillIndustry();
	screen.getByLabelText("First name").focus();

	submit();

	expect(
		await screen.findByText(
			"Something went wrong submitting your application. Please try again."
		)
	).toBeInTheDocument();
	expect(
		screen.getByRole("button", { name: /Submit application/ })
	).toHaveFocus();
});

test("a failed Turnstile check shows the message, keeps every answer, and sends nothing", async () => {
	answerTurnstile((options) => {
		options["error-callback"]("110200");
	});
	renderSignUp();
	fillLetter();
	await fillIndustry();

	submit();

	expect(
		await screen.findByText(
			"Something went wrong submitting your application. Please try again."
		)
	).toBeInTheDocument();
	expect(mutateAsync).not.toHaveBeenCalled();
	expect(screen.getByLabelText("First name")).toHaveValue("Ada");
	expect(
		screen.getByLabelText("Why do you want to join J floor?")
	).toHaveValue("To build.");
	expect(folding.props).toBeNull();
});

test("a refused server call shows the message and keeps every answer", async () => {
	mutateAsync.mockRejectedValueOnce(new Error("boom"));
	renderSignUp();
	fillLetter();
	await fillIndustry();

	submit();

	expect(
		await screen.findByText(
			"Something went wrong submitting your application. Please try again."
		)
	).toBeInTheDocument();
	expect(screen.getByLabelText("First name")).toHaveValue("Ada");
	expect(
		screen.getByLabelText("Why do you want to join J floor?")
	).toHaveValue("To build.");
	expect(screen.queryByText(/NOT SENT yet/)).not.toBeInTheDocument();
	expect(folding.props).toBeNull();
});

test("while the application is sent the form is disabled, and a second submit sends nothing", async () => {
	mutateAsync.mockImplementation(() => new Promise(() => null));
	renderSignUp();
	fillLetter();
	await fillIndustry();

	submit();
	await waitFor(() => {
		expect(
			screen.getByRole("button", { name: /Submit application/ })
		).toBeDisabled();
	});
	expect(screen.getByLabelText("First name")).toBeDisabled();

	submit();
	await waitFor(() => {
		expect(mutateAsync).toHaveBeenCalledOnce();
	});

	submit();
	await new Promise((resolve) => setTimeout(resolve, 20));

	expect(mutateAsync).toHaveBeenCalledOnce();
});

test("a second link appears once the first has a value, and typing in it keeps the same field and focus", async () => {
	renderSignUp();
	expect(screen.queryAllByLabelText(LINK_LABEL)).toHaveLength(0);

	type(
		"Link to your profile (LinkedIn, X, GitHub, or site)",
		"https://example.com/ada"
	);
	const second = await screen.findByLabelText(LINK_LABEL);
	second.focus();
	fireEvent.input(second, { target: { value: "https://example.org/a" } });

	// Typing in it shows the next slot too; the field itself must stay put.
	expect(screen.getAllByLabelText(LINK_LABEL)[0]).toBe(second);
	expect(document.activeElement).toBe(second);
	expect(second).toHaveValue("https://example.org/a");
});

test("an invalid link is refused and listed under the contact paragraph", async () => {
	renderSignUp();
	fillLetter();
	type("Link to your profile (LinkedIn, X, GitHub, or site)", "not-a-url");

	submit();

	expect(
		await screen.findByText("Profile link: Enter a valid URL (https://…).")
	).toBeInTheDocument();
	expect(mutateAsync).not.toHaveBeenCalled();
	expect(
		screen.getByLabelText(
			"Link to your profile (LinkedIn, X, GitHub, or site)"
		)
	).toHaveAttribute("aria-invalid", "true");
});

test("team size keeps only digits, up to three", () => {
	renderSignUp();

	type("Team size", "1a2-3456");

	expect(screen.getByLabelText("Team size")).toHaveValue("123");
});

test("industries can be picked by searching, several in a row, with the list still open", async () => {
	renderSignUp();
	fireEvent.click(screen.getByRole("button", { name: INDUSTRY }));

	await pickIndustry("AI", "AI / ML");
	await pickIndustry("Data", "Data / Analytics");

	expect(screen.getByLabelText("Search industries")).toBeInTheDocument();
	expect(screen.getByRole("option", { name: "AI / ML" })).toHaveAttribute(
		"aria-selected",
		"true"
	);
	expect(
		screen.getByRole("option", { name: "Data / Analytics" })
	).toHaveAttribute("aria-selected", "true");
	expect(screen.getByRole("button", { name: INDUSTRY })).toHaveTextContent(
		"AI / ML, Data / Analytics"
	);
});

test("the industry list works from the keyboard: arrows, search, Enter for several picks, Escape to close", async () => {
	render(() => <SignUp />);
	const blank = screen.getByRole("button", { name: INDUSTRY });
	blank.focus();
	fireEvent.keyDown(blank, { key: "ArrowDown" });
	const search = await screen.findByLabelText("Search industries");
	await waitFor(() => {
		expect(search).toHaveFocus();
	});

	fireEvent.input(search, { target: { value: "AI" } });
	await waitFor(() => {
		expect(screen.getByRole("option", { name: "AI / ML" })).toHaveAttribute(
			"data-highlighted"
		);
	});
	fireEvent.keyDown(search, { key: "Enter" });
	await waitFor(() => {
		expect(blank).toHaveTextContent("AI / ML");
	});
	expect(search).toHaveValue("");

	fireEvent.input(search, { target: { value: "Data" } });
	await waitFor(() => {
		expect(
			screen.getByRole("option", { name: "Data / Analytics" })
		).toHaveAttribute("data-highlighted");
	});
	fireEvent.keyDown(search, { key: "Enter" });
	await waitFor(() => {
		expect(blank).toHaveTextContent("AI / ML, Data / Analytics");
	});

	fireEvent.keyDown(search, { key: "Escape" });
	await waitFor(() => {
		expect(industryList()).toHaveAttribute("data-state", "closed");
	});
});

test("the industry trigger's name says it is required and what is picked", async () => {
	renderSignUp();
	expect(screen.getByRole("button", { name: INDUSTRY })).toHaveAccessibleName(
		"Industry / vertical, required: none picked"
	);

	fireEvent.click(screen.getByRole("button", { name: INDUSTRY }));
	await pickIndustry("AI", "AI / ML");

	expect(screen.getByRole("button", { name: INDUSTRY })).toHaveAccessibleName(
		"Industry / vertical, required: AI / ML"
	);
});

test("Escape closes the industry list, and so does a press outside it", async () => {
	renderSignUp();
	fireEvent.click(screen.getByRole("button", { name: INDUSTRY }));
	await screen.findByLabelText("Search industries");
	await waitFor(() => {
		expect(industryList()).toHaveAttribute("data-state", "open");
	});

	fireEvent.keyDown(screen.getByLabelText("Search industries"), {
		key: "Escape",
	});
	await waitFor(() => {
		expect(industryList()).toHaveAttribute("data-state", "closed");
	});

	fireEvent.click(screen.getByRole("button", { name: INDUSTRY }));
	await waitFor(() => {
		expect(industryList()).toHaveAttribute("data-state", "open");
	});

	// Ark attaches its press-outside listener after a timer, so the press is
	// repeated until the list has heard one.
	await waitFor(() => {
		fireEvent.pointerDown(document.body, {
			button: 0,
			pointerType: "mouse",
		});
		fireEvent.pointerUp(document.body, { button: 0, pointerType: "mouse" });
		expect(industryList()).toHaveAttribute("data-state", "closed");
	});
});

test("a search with no match says so and offers Other", async () => {
	renderSignUp();
	fireEvent.click(screen.getByRole("button", { name: INDUSTRY }));

	fireEvent.input(await screen.findByLabelText("Search industries"), {
		target: { value: "zzzz" },
	});

	expect(
		await screen.findByText("Nothing matches. Pick Other.")
	).toBeInTheDocument();
});

test("the signature shows the name once there is one", () => {
	renderSignUp();
	expect(screen.queryByText("Ada Lovelace")).not.toBeInTheDocument();

	type("First name", "Ada");
	type("Last name", "Lovelace");

	expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
});

test("links the privacy notice under the submit button", () => {
	renderSignUp();

	const link = screen.getByRole("link", { name: "Privacy notice" });
	expect(link).toHaveAttribute("href", "/privacy");
	expect(link.closest("p")).toHaveTextContent(
		"How we handle your data: Privacy notice"
	);
});

test("accepted with motion: the folding screen shows with the sheet's box, focus goes to the heading, and the page is sent when the fold ends", async () => {
	renderSignUp();
	fillLetter();
	await fillIndustry();

	submit();

	const finish = await screen.findByRole("button", {
		name: "Finish folding",
	});
	expect(folding.props?.sheet).toBeDefined();
	expect(
		screen.queryByRole("button", { name: /Submit application/ })
	).not.toBeInTheDocument();
	// The heading takes focus at once, so focus never falls to the body.
	expect(screen.getByRole("heading", { name: SENT_HEADING })).toHaveFocus();
	expect(scrollTo).not.toHaveBeenCalled();

	fireEvent.click(finish);

	await waitFor(() => {
		expect(
			screen.queryByRole("button", { name: "Finish folding" })
		).not.toBeInTheDocument();
	});
	expect(screen.getByRole("heading", { name: SENT_HEADING })).toHaveFocus();
	expect(screen.getByText(/NOT SENT yet/)).toBeInTheDocument();
});

test("accepted with reduced motion: no folding, the page goes to its top, and the sent heading has focus", async () => {
	isReducedMotion = true;
	renderSignUp();
	fillLetter();
	await fillIndustry();

	submit();

	expect(
		await screen.findByRole("heading", { name: SENT_HEADING })
	).toHaveFocus();
	expect(
		screen.queryByRole("button", { name: "Finish folding" })
	).not.toBeInTheDocument();
	expect(folding.props).toBeNull();
	expect(scrollTo).toHaveBeenCalledWith(0, 0);
});

/** A Turnstile the test plays: each render makes a widget, and the test
 *  calls its callbacks with the tokens it wants. */
function installSolver() {
	const widgets: TurnstileRenderOptions[] = [];
	const fake = {
		render: vi.fn(
			(_container: HTMLElement, options: TurnstileRenderOptions) => {
				widgets.push(options);
				return `widget-${widgets.length}`;
			}
		),
		remove: vi.fn(() => null),
		reset: vi.fn(() => null),
	};
	window.turnstile = fake;
	function latest(): TurnstileRenderOptions {
		const options = widgets.at(-1);
		if (!options) throw new Error("no widget rendered");
		return options;
	}
	function solve(token: string) {
		latest().callback(token);
	}
	return { fake, latest, solve };
}

function focusForm() {
	fireEvent.focusIn(
		screen
			.getByRole("button", { name: /Submit application/ })
			.closest("form")!
	);
}

/** Lets the pending promise chain and a zero-delay timer run. */
function settle() {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

const SUBMIT_FAILED_MESSAGE =
	"Something went wrong submitting your application. Please try again.";

test("focus renders one widget, and a second focus renders none", async () => {
	const solver = installSolver();
	renderSignUp();
	focusForm();
	await waitFor(() => {
		expect(solver.fake.render).toHaveBeenCalledTimes(1);
	});
	focusForm();
	await settle();

	expect(solver.fake.render).toHaveBeenCalledTimes(1);
});

test("a submit with a token that is already ready sends it without a new check", async () => {
	const solver = installSolver();
	renderSignUp();
	focusForm();
	await waitFor(() => {
		expect(solver.fake.render).toHaveBeenCalledTimes(1);
	});
	solver.solve("token-ready");
	fillLetter();
	await fillIndustry();

	submit();

	await waitFor(() => {
		expect(mutateAsync).toHaveBeenCalledWith(
			expect.objectContaining({ token: "token-ready" })
		);
	});
	expect(solver.fake.render).toHaveBeenCalledTimes(1);
});

test("a submit before the token is ready waits for it, then sends it", async () => {
	const solver = installSolver();
	renderSignUp();
	focusForm();
	await waitFor(() => {
		expect(solver.fake.render).toHaveBeenCalledTimes(1);
	});
	fillLetter();
	await fillIndustry();

	submit();
	await settle();
	expect(mutateAsync).not.toHaveBeenCalled();

	solver.solve("token-late");
	await waitFor(() => {
		expect(mutateAsync).toHaveBeenCalledWith(
			expect.objectContaining({ token: "token-late" })
		);
	});
});

test("a token is never sent twice: after a refused answer, the next submit sends a new token", async () => {
	const solver = installSolver();
	mutateAsync.mockRejectedValueOnce(new Error("boom"));
	renderSignUp();
	focusForm();
	await waitFor(() => {
		expect(solver.fake.render).toHaveBeenCalledTimes(1);
	});
	solver.solve("token-first");
	fillLetter();
	await fillIndustry();
	submit();
	expect(await screen.findByText(SUBMIT_FAILED_MESSAGE)).toBeInTheDocument();
	expect(solver.fake.reset).toHaveBeenCalledWith("widget-1");

	solver.solve("token-second");
	submit();

	await waitFor(() => {
		expect(mutateAsync).toHaveBeenCalledTimes(2);
	});
	expect(mutateAsync.mock.calls[0]?.[0]).toMatchObject({
		token: "token-first",
	});
	expect(mutateAsync.mock.calls[1]?.[0]).toMatchObject({
		token: "token-second",
	});
});

test("expiry renews by itself, and the submit sends the renewed token", async () => {
	const solver = installSolver();
	renderSignUp();
	focusForm();
	await waitFor(() => {
		expect(solver.fake.render).toHaveBeenCalledTimes(1);
	});
	solver.solve("token-old");
	solver.latest()["expired-callback"]();
	solver.solve("token-renewed");
	fillLetter();
	await fillIndustry();

	submit();

	await waitFor(() => {
		expect(mutateAsync).toHaveBeenCalledWith(
			expect.objectContaining({ token: "token-renewed" })
		);
	});
});

test("expiry with no renewal fails the submit 30 seconds after the click", async () => {
	const solver = installSolver();
	renderSignUp();
	focusForm();
	await waitFor(() => {
		expect(solver.fake.render).toHaveBeenCalledTimes(1);
	});
	solver.latest()["expired-callback"]();
	fillLetter();
	await fillIndustry();
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	try {
		submit();
		await vi.advanceTimersByTimeAsync(29_999);
		expect(
			screen.queryByText(SUBMIT_FAILED_MESSAGE)
		).not.toBeInTheDocument();

		await vi.advanceTimersByTimeAsync(1);
		expect(screen.getByText(SUBMIT_FAILED_MESSAGE)).toBeInTheDocument();
		expect(mutateAsync).not.toHaveBeenCalled();
	} finally {
		vi.useRealTimers();
	}
});

test("an error while writing shows no message, and the next submit starts a new check", async () => {
	const solver = installSolver();
	const warn = vi.spyOn(console, "warn").mockImplementation(() => null);
	renderSignUp();
	focusForm();
	await waitFor(() => {
		expect(solver.fake.render).toHaveBeenCalledTimes(1);
	});
	solver.latest()["error-callback"]("110200");
	await settle();
	expect(screen.queryByText(SUBMIT_FAILED_MESSAGE)).not.toBeInTheDocument();
	expect(warn).toHaveBeenCalledWith(expect.stringContaining("110200"));
	fillLetter();
	await fillIndustry();

	submit();
	await waitFor(() => {
		expect(solver.fake.render).toHaveBeenCalledTimes(2);
	});
	solver.solve("token-after-error");

	await waitFor(() => {
		expect(mutateAsync).toHaveBeenCalledWith(
			expect.objectContaining({ token: "token-after-error" })
		);
	});
});

test("unmount removes the widget", async () => {
	const solver = installSolver();
	const page = renderSignUp();
	focusForm();
	await waitFor(() => {
		expect(solver.fake.render).toHaveBeenCalledTimes(1);
	});

	page.unmount();

	expect(solver.fake.remove).toHaveBeenCalledWith("widget-1");
});
