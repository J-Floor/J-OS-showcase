import { cleanup, render, screen } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { HouseEvent } from "./content.ts";
import { Events } from "./Events.tsx";

beforeEach(() => {
	// Motion off, so the calendar renders as the plain list.
	vi.stubGlobal("matchMedia", () => ({ matches: false }));
});
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});
const now = Date.parse("2026-11-15T12:00:00Z");
const upcoming: HouseEvent = {
	title: "Soon",
	start: "2026-12-03T17:00:00.000Z",
	end: "2026-12-03T19:00:00.000Z",
	description: "Come along",
	registration: "https://example.com/r",
};
const past: HouseEvent = {
	title: "Gone",
	start: "2026-11-05T17:00:00.000Z",
	end: "2026-11-05T19:00:00.000Z",
	description: "",
	registration: "https://example.com/old",
};
it("renders upcoming and recent groups from data", () => {
	render(() => <Events now={now} events={[upcoming, past]} />);
	expect(screen.getByText("Soon")).toBeTruthy();
	expect(screen.getByText("Gone")).toBeTruthy();
	expect(screen.getByText("Come along")).toBeTruthy();
	expect(screen.queryByText(/Demo events/u)).toBeNull();
	expect(screen.queryByText(/Sample/u)).toBeNull();
});
it("shows the fallback when nothing is upcoming", () => {
	render(() => <Events now={now} events={[past]} />);
	expect(screen.getByText(/No upcoming events/u)).toBeTruthy();
});
it("omits empty descriptions and links only upcoming registrations", () => {
	const { container } = render(() => (
		<Events now={now} events={[upcoming, past]} />
	));
	const rows = container.querySelectorAll("li");
	expect(rows).toHaveLength(2);
	expect(rows[1].querySelectorAll("p")).toHaveLength(0);
	expect(rows[1].querySelector("a")).toBeNull();
	const link = rows[0].querySelector("a");
	expect(link?.getAttribute("href")).toBe("https://example.com/r");
	expect(link?.textContent).toBe("Register ↗");
});
it("lists every upcoming event, so each can be registered for", () => {
	const events = [1, 2, 3, 4, 5, 6].map((day) => ({
		...upcoming,
		title: `Evening ${day}`,
		start: `2026-12-0${day}T17:00:00.000Z`,
		end: `2026-12-0${day}T19:00:00.000Z`,
	}));
	render(() => <Events now={now} events={events} />);
	expect(screen.getAllByRole("link", { name: /Register/u })).toHaveLength(6);
});
it("keeps the same cards when only the clock moves on", () => {
	const [clock, setClock] = createSignal(now);
	const { container } = render(() => (
		<Events now={clock()} events={[upcoming, past]} />
	));
	const before = [...container.querySelectorAll("li")];
	setClock(now + 1000);
	expect([...container.querySelectorAll("li")]).toEqual(before);
	expect(container.querySelector("li")).toBe(before[0]);
});
