// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderAs } from "../../../test-stubs/renderAs.tsx";
import type { Role } from "../../lib/ability.tsx";

// The log has its own tests. Here it is a stub that writes the source it is
// handed into the DOM, so each test reads which record the section shows.
vi.mock("./LogView.tsx", () => ({
	LogView: (props: { source: unknown }) => (
		<output data-testid="log-view">{JSON.stringify(props.source)}</output>
	),
}));

import { LogSection } from "./LogSection.tsx";

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

function mountSection(role: Role, id: string | undefined) {
	return renderAs(role, () => <LogSection table="tasks" id={id} />);
}

function logTrigger(): HTMLElement {
	return screen.getByRole("button", { name: "Log" });
}

/** zag's accordion acts on a click only once its trigger has focus, as in a
 *  browser, where the press focuses the button first. (Same as the DS
 *  Accordion's own test.) */
async function press(element: HTMLElement): Promise<void> {
	element.focus();
	fireEvent.click(element);
	await vi.advanceTimersByTimeAsync(0);
}

describe("LogSection", () => {
	it("opens to the record's log, with Open all logs in its header", async () => {
		mountSection("board", "t1");
		await press(logTrigger());
		expect(screen.getByTestId("log-view").textContent).toContain(
			'"entity":"tasks:t1"'
		);
		expect(screen.getByText("Open all logs").closest("a")).toHaveAttribute(
			"href",
			"/log?entity=tasks%3At1"
		);
	});

	it("mounts no log until the section is opened, though its header links to the full log", () => {
		mountSection("board", "t1");
		expect(logTrigger()).toBeInTheDocument();
		expect(screen.queryByTestId("log-view")).toBeNull();
		// The header's link needs no open section.
		expect(screen.getByText("Open all logs")).toBeInTheDocument();
	});

	it("closes, and reopens with the log back", async () => {
		mountSection("board", "t1");
		await press(logTrigger());
		expect(screen.getByTestId("log-view")).toBeInTheDocument();

		await press(logTrigger());
		await vi.advanceTimersByTimeAsync(1000);
		expect(logTrigger()).toHaveAttribute("aria-expanded", "false");

		await press(logTrigger());
		expect(screen.getByTestId("log-view")).toBeInTheDocument();
		expect(screen.getByText("Open all logs")).toBeInTheDocument();
	});

	it("renders nothing for a member", () => {
		mountSection("member", "t1");
		expect(screen.queryByRole("button", { name: "Log" })).toBeNull();
		expect(screen.queryByTestId("log-view")).toBeNull();
	});

	it("renders nothing while there is no record yet", () => {
		mountSection("board", undefined);
		expect(screen.queryByRole("button", { name: "Log" })).toBeNull();
		expect(screen.queryByTestId("log-view")).toBeNull();
	});
});
