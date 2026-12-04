// @vitest-environment happy-dom
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, expect, test, vi } from "vitest";

const convexMock = vi.hoisted(() => ({
	flagged: Object.create(null) as Record<string, string>,
}));

vi.mock("convex-solidjs", () => ({
	useQuery: () => ({
		data: () => convexMock.flagged,
		error: () => {},
		isLoading: () => false,
	}),
}));

import { VentureLink } from "./VentureLink.tsx";

afterEach(() => {
	cleanup();
	convexMock.flagged = {};
});

test("a link is an anchor with its label that opens in a new tab", () => {
	render(() => (
		<VentureLink
			link={{ label: "Site", url: "https://example.com/" }}
			class="extra"
		/>
	));
	const anchor = screen.getByRole("link", { name: "Site" });
	expect(anchor).toHaveAttribute("href", "https://example.com/");
	expect(anchor).toHaveAttribute("target", "_blank");
	expect(anchor).toHaveClass("extra");
});

test("an unlabelled link shows its URL", () => {
	render(() => (
		<VentureLink link={{ label: "", url: "https://example.com/" }} />
	));
	expect(screen.getByRole("link")).toHaveTextContent("https://example.com/");
});

test("a flagged link is text with a warning, never an anchor", () => {
	convexMock.flagged = { "https://example.com/bad": "MALWARE" };
	render(() => (
		<VentureLink link={{ label: "", url: "https://example.com/bad" }} />
	));
	expect(screen.queryByRole("link")).toBeNull();
	expect(screen.getByText(/https:\/\/example\.com\/bad/)).toBeInTheDocument();
});
