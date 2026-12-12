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

import { createSignal } from "solid-js";

import {
	personLogUrl,
	PersonTimeline,
	type PersonLogSide,
} from "./PersonTimeline.tsx";

const PERSON = "p1" as Id<"people">;

function shownSource(): unknown {
	return JSON.parse(screen.getByTestId("log-view").textContent);
}

/** The timeline as the sheet mounts it: the sheet owns the side. */
function mount() {
	const [side, setSide] = createSignal<PersonLogSide>("about");
	render(() => (
		<PersonTimeline
			personId={PERSON}
			side={side()}
			onSideChange={setSide}
		/>
	));
	return side;
}

describe("PersonTimeline", () => {
	afterEach(() => {
		cleanup();
	});

	it("shows the rows about the person on the Subject side", () => {
		mount();
		expect(shownSource()).toEqual({
			subject: { person: PERSON, side: "about" },
		});
	});

	it("Actor asks the sheet for the rows by the person, and shows them", async () => {
		const side = mount();
		fireEvent.click(screen.getByRole("radio", { name: "Actor" }));
		await waitFor(() => {
			expect(side()).toBe("by");
			expect(shownSource()).toEqual({
				subject: { person: PERSON, side: "by" },
			});
		});
	});

	it("switches back to Subject", async () => {
		const side = mount();
		fireEvent.click(screen.getByRole("radio", { name: "Actor" }));
		await waitFor(() => {
			expect(side()).toBe("by");
		});
		fireEvent.click(screen.getByRole("radio", { name: "Subject" }));
		await waitFor(() => {
			expect(side()).toBe("about");
			expect(shownSource()).toEqual({
				subject: { person: PERSON, side: "about" },
			});
		});
	});
});

describe("personLogUrl", () => {
	it("opens the rows about the person, or the rows by them", () => {
		expect(personLogUrl(PERSON, "about")).toBe("/log?person=p1");
		expect(personLogUrl(PERSON, "by")).toBe("/log?actor=p1");
	});
});
