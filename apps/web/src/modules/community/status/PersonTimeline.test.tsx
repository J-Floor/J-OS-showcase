// @vitest-environment happy-dom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";

// The log has its own tests. Here it is a stub that writes the source it is
// handed into the DOM. It reads `props.source` inside JSX, so a switch in the
// timeline shows up as new text, as the real log would re-read its source.
vi.mock("../../../shared/log/LogView.tsx", () => ({
	LogView: (props: { source: unknown }) => (
		<output data-testid="log-view">{JSON.stringify(props.source)}</output>
	),
}));

import { PersonTimeline } from "./PersonTimeline.tsx";

const PERSON = "p1" as Id<"people">;

function shownSource(): unknown {
	return JSON.parse(screen.getByTestId("log-view").textContent);
}

describe("PersonTimeline", () => {
	afterEach(() => {
		cleanup();
	});

	it("shows what happened to the person by default", () => {
		render(() => <PersonTimeline personId={PERSON} />);
		expect(shownSource()).toEqual({
			subject: { person: PERSON, side: "about" },
		});
		expect(
			screen.getByRole("link", { name: "Open in log" })
		).toHaveAttribute("href", "/log?person=p1");
	});

	it("switches the log to what the person did, and the link with it", async () => {
		render(() => <PersonTimeline personId={PERSON} />);
		fireEvent.click(screen.getByRole("radio", { name: "By them" }));
		await waitFor(() => {
			expect(shownSource()).toEqual({
				subject: { person: PERSON, side: "by" },
			});
		});
		expect(
			screen.getByRole("link", { name: "Open in log" })
		).toHaveAttribute("href", "/log?actor=p1");
	});

	it("switches back to About them", async () => {
		render(() => <PersonTimeline personId={PERSON} />);
		fireEvent.click(screen.getByRole("radio", { name: "By them" }));
		await waitFor(() => {
			expect(shownSource()).toEqual({
				subject: { person: PERSON, side: "by" },
			});
		});
		fireEvent.click(screen.getByRole("radio", { name: "About them" }));
		await waitFor(() => {
			expect(shownSource()).toEqual({
				subject: { person: PERSON, side: "about" },
			});
		});
		expect(
			screen.getByRole("link", { name: "Open in log" })
		).toHaveAttribute("href", "/log?person=p1");
	});
});
