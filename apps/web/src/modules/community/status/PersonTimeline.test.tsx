// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";

// The log has its own tests. Here it is a stub that writes the source it is
// handed into the DOM. It reads `props.source` inside JSX, so a chip switch
// shows up as new text, as the real log would query afresh.
vi.mock("../../../shared/log/LogView.tsx", () => ({
	LogView: (props: { source: unknown; emptyTitle?: string }) => (
		<>
			<output data-testid="log-view">
				{JSON.stringify(props.source)}
			</output>
			<output data-testid="empty-title">{props.emptyTitle ?? ""}</output>
		</>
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

/** The side the log was asked for, or null when no log is mounted. */
function queriedSide(): string | null {
	const view = screen.queryByTestId("log-view");
	if (!view) return null;
	const source = JSON.parse(view.textContent) as {
		subject: { side: string };
	};
	return source.subject.side;
}

function chip(name: string): HTMLElement {
	return screen.getByRole("button", { name });
}

/** The timeline as the sheet mounts it: the sheet owns the on-sides. */
function mount() {
	const [sides, setSides] = createSignal<ReadonlySet<PersonLogSide>>(
		new Set<PersonLogSide>(["about", "by"])
	);
	render(() => (
		<PersonTimeline
			personId={PERSON}
			sides={sides()}
			onSidesChange={setSides}
		/>
	));
	return sides;
}

describe("PersonTimeline", () => {
	afterEach(() => {
		cleanup();
	});

	it("reads both sides at once, with both chips on by default", () => {
		mount();
		expect(shownSource()).toEqual({
			subject: { person: PERSON, side: "both" },
		});
		expect(chip("Subject")).toHaveAttribute("aria-pressed", "true");
		expect(chip("Actor")).toHaveAttribute("aria-pressed", "true");
	});

	it("with Actor off, reads the rows about them on their own, in a full window", () => {
		const sides = mount();
		fireEvent.click(chip("Actor"));
		expect([...sides()]).toEqual(["about"]);
		expect(chip("Actor")).toHaveAttribute("aria-pressed", "false");
		expect(queriedSide()).toBe("about");
	});

	it("with Subject off, reads the rows by them on their own", () => {
		mount();
		fireEvent.click(chip("Subject"));
		expect(chip("Subject")).toHaveAttribute("aria-pressed", "false");
		expect(queriedSide()).toBe("by");
	});

	it("with both off, reads nothing; turning one back on reads its side", () => {
		mount();
		fireEvent.click(chip("Subject"));
		fireEvent.click(chip("Actor"));
		expect(queriedSide()).toBeNull();
		fireEvent.click(chip("Actor"));
		expect(queriedSide()).toBe("by");
	});
});

function on(...sides: PersonLogSide[]): ReadonlySet<PersonLogSide> {
	return new Set<PersonLogSide>(sides);
}

describe("personLogUrl", () => {
	it("Subject alone opens the rows about the person", () => {
		expect(personLogUrl(PERSON, on("about"))).toBe("/log?person=p1");
	});

	it("Actor alone opens the rows by the person", () => {
		expect(personLogUrl(PERSON, on("by"))).toBe("/log?actor=p1");
	});

	it("both sides, or neither, open the person's rows: the log page has no OR filter", () => {
		expect(personLogUrl(PERSON, on("about", "by"))).toBe("/log?person=p1");
		expect(personLogUrl(PERSON, on())).toBe("/log?person=p1");
	});
});

describe("PersonTimeline chips", () => {
	afterEach(() => {
		cleanup();
	});

	it("groups the two chips under the name Show", () => {
		mount();
		expect(screen.getByRole("group", { name: "Show" })).toContainElement(
			chip("Subject")
		);
		expect(screen.getByRole("group", { name: "Show" })).toContainElement(
			chip("Actor")
		);
	});

	it("says to turn a side on when both chips are off", () => {
		mount();
		fireEvent.click(chip("Subject"));
		fireEvent.click(chip("Actor"));
		expect(
			screen.getByText("Turn on Subject or Actor to see rows")
		).toBeInTheDocument();
	});

	it("says no log yet while one chip is still on", () => {
		mount();
		fireEvent.click(chip("Subject"));
		expect(screen.getByTestId("empty-title").textContent).toBe(
			"No log yet"
		);
	});
});
