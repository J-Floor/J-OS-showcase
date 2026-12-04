// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const convexMock = vi.hoisted(() => ({
	flagged: Object.create(null) as Record<string, string>,
	args: [] as unknown[],
}));

vi.mock("convex-solidjs", () => ({
	useQuery: (_reference: unknown, args: () => unknown) => {
		convexMock.args.push(args());
		return {
			data: () => convexMock.flagged,
			error: () => {},
			isLoading: () => false,
		};
	},
}));

import { SafeLink, SafeLinkView } from "./SafeLink.tsx";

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
	convexMock.args = [];
});
afterEach(cleanup);

test("a clean link is an anchor that opens in a new tab", () => {
	render(() => (
		<SafeLink url="https://example.com/" label="Site" class="extra" />
	));
	const anchor = screen.getByRole("link", { name: "Site" });
	expect(anchor).toHaveAttribute("href", "https://example.com/");
	expect(anchor).toHaveAttribute("target", "_blank");
	expect(anchor).toHaveAttribute("rel", "noopener noreferrer");
	expect(anchor).toHaveClass("extra");
	expect(convexMock.args).toContainEqual({ urls: ["https://example.com/"] });
});

test("an unlabelled link shows its URL", () => {
	render(() => <SafeLink url="https://example.com/" />);
	expect(screen.getByRole("link")).toHaveTextContent("https://example.com/");
});

test("a link the backend flags is text with a warning, never an anchor", async () => {
	convexMock.flagged = { "https://example.com/": "MALWARE" };
	render(() => <SafeLink url="https://example.com/" />);
	expect(screen.queryByRole("link")).toBeNull();
	expect(screen.getByText(/https:\/\/example\.com\//)).toBeInTheDocument();
	await expectWarning();
});

test("a view given a threat asks for nothing itself", () => {
	render(() => <SafeLinkView url="https://example.com/" threat="PHISHING" />);
	expect(convexMock.args).toEqual([]);
	expect(screen.queryByRole("link")).toBeNull();
});
