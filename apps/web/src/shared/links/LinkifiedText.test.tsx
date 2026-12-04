// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const convexMock = vi.hoisted(() => ({
	flagged: Object.create(null) as Record<string, string>,
	argsRefs: [] as unknown[],
	signalFlagged: undefined as (() => Record<string, string>) | undefined,
	calls: [] as { args: unknown; enabled: boolean | undefined }[],
}));

// `api` references are proxies that are not `===`-stable: no routing by identity.
vi.mock("convex-solidjs", () => ({
	useQuery: (
		_reference: unknown,
		args: () => unknown,
		options: () => { enabled?: boolean }
	) => {
		convexMock.argsRefs.push(args);
		convexMock.calls.push({
			args: args(),
			enabled: options().enabled,
		});
		return {
			data: () =>
				(convexMock.signalFlagged ?? (() => convexMock.flagged))(),
			error: () => {},
			isLoading: () => false,
		};
	},
}));

import { LinkifiedText } from "./LinkifiedText.tsx";

const PAST_TOOLTIP_DELAY_MS = 1000;

/** Hover the warning icon and read the tooltip it opens. */
async function expectWarning() {
	vi.useFakeTimers();
	try {
		const trigger = document.querySelector(
			'[data-scope="tooltip"][data-part="trigger"]'
		);
		expect(trigger).not.toBeNull();
		fireEvent.pointerMove(trigger!);
		await vi.advanceTimersByTimeAsync(PAST_TOOLTIP_DELAY_MS);
		expect(screen.getByRole("tooltip")).toHaveTextContent(
			"Flagged by Safe Browsing: MALWARE"
		);
	} finally {
		vi.useRealTimers();
	}
}

beforeEach(() => {
	convexMock.flagged = {};
	convexMock.calls = [];
	convexMock.argsRefs = [];
	convexMock.signalFlagged = undefined;
});
afterEach(cleanup);

test("a clean link is an anchor that opens in a new tab, text around it stays", () => {
	const { container } = render(() => (
		<LinkifiedText text="see https://example.com/a." />
	));
	const anchor = screen.getByRole("link", { name: "https://example.com/a" });
	expect(anchor).toHaveAttribute("href", "https://example.com/a");
	expect(anchor).toHaveAttribute("target", "_blank");
	expect(anchor).toHaveAttribute("rel", "noopener noreferrer");
	expect(container.textContent).toBe("see https://example.com/a.");
	expect(convexMock.calls.at(-1)).toEqual({
		args: { urls: ["https://example.com/a"] },
		enabled: true,
	});
});

test("a flagged link is text with a warning, never an anchor", async () => {
	convexMock.flagged = { "https://example.com/a": "MALWARE" };
	const { container } = render(() => (
		<LinkifiedText text="see https://example.com/a." />
	));
	expect(screen.queryByRole("link", { name: /example\.com/ })).toBeNull();
	expect(container.textContent).toContain("see https://example.com/a");
	await expectWarning();
});

test("only the flagged link of two loses its anchor", () => {
	convexMock.flagged = { "https://example.com/bad": "MALWARE" };
	render(() => (
		<LinkifiedText text="https://example.com/ok https://example.com/bad" />
	));
	expect(screen.getAllByRole("link")).toHaveLength(1);
	expect(screen.getByRole("link")).toHaveAttribute(
		"href",
		"https://example.com/ok"
	);
});

test("text without a link asks for nothing", () => {
	render(() => <LinkifiedText text="no links here" />);
	expect(convexMock.calls.every((call) => call.enabled === false)).toBe(true);
	expect(screen.queryByRole("link")).toBeNull();
});

test("undefined text renders nothing", () => {
	const { container } = render(() => <LinkifiedText text={undefined} />);
	expect(container.textContent).toBe("");
	expect(screen.queryByRole("link")).toBeNull();
});

test("a www address shows as typed and links to its https form", () => {
	render(() => <LinkifiedText text="www.example.org" />);
	const anchor = screen.getByRole("link", { name: "www.example.org" });
	expect(anchor).toHaveAttribute("href", "https://www.example.org/");
});

test("a verdict that arrives after the first render removes the anchor", () => {
	const [flagged, setFlagged] = createSignal<Record<string, string>>({});
	convexMock.signalFlagged = flagged;
	render(() => <LinkifiedText text="see https://example.com/a" />);
	expect(screen.getByRole("link")).toBeInTheDocument();
	setFlagged({ "https://example.com/a": "MALWARE" });
	expect(screen.queryByRole("link")).toBeNull();
});

test("a new text with the same links does not change the query args", () => {
	const [text, setText] = createSignal("see https://example.com/a");
	render(() => <LinkifiedText text={text()} />);
	const args = convexMock.calls.length;
	setText("look at https://example.com/a now");
	expect(convexMock.calls.at(-1)?.args).toEqual({
		urls: ["https://example.com/a"],
	});
	expect(convexMock.calls).toHaveLength(args);
});
