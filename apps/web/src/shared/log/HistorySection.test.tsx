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

import { HistorySection } from "./HistorySection.tsx";

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

function mountSection(role: Role, id: string | undefined) {
	return renderAs(role, () => <HistorySection table="tasks" id={id} />);
}

function historyTrigger(): HTMLElement {
	return screen.getByRole("button", { name: "History" });
}

/** zag's accordion acts on a click only once its trigger has focus, as in a
 *  browser, where the press focuses the button first. (Same as the DS
 *  Accordion's own test.) */
async function press(element: HTMLElement): Promise<void> {
	element.focus();
	fireEvent.click(element);
	await vi.advanceTimersByTimeAsync(0);
}

describe("HistorySection", () => {
	it("opens to the record's log, with Open in log beside it", async () => {
		mountSection("board", "t1");
		await press(historyTrigger());
		expect(screen.getByTestId("log-view").textContent).toContain(
			'"entity":"tasks:t1"'
		);
		expect(screen.getByText("Open in log").closest("a")).toHaveAttribute(
			"href",
			"/log?entity=tasks%3At1"
		);
	});

	it("mounts no log until the section is opened", () => {
		mountSection("board", "t1");
		expect(historyTrigger()).toBeInTheDocument();
		expect(screen.queryByTestId("log-view")).toBeNull();
		expect(screen.queryByText("Open in log")).toBeNull();
	});

	it("closes, and reopens with the log back", async () => {
		mountSection("board", "t1");
		await press(historyTrigger());
		expect(screen.getByTestId("log-view")).toBeInTheDocument();

		await press(historyTrigger());
		await vi.advanceTimersByTimeAsync(1000);
		expect(historyTrigger()).toHaveAttribute("aria-expanded", "false");

		await press(historyTrigger());
		expect(screen.getByTestId("log-view")).toBeInTheDocument();
		expect(screen.getByText("Open in log")).toBeInTheDocument();
	});

	it("renders nothing for a member", () => {
		mountSection("member", "t1");
		expect(screen.queryByRole("button", { name: "History" })).toBeNull();
		expect(screen.queryByTestId("log-view")).toBeNull();
	});

	it("renders nothing while there is no record yet", () => {
		mountSection("board", undefined);
		expect(screen.queryByRole("button", { name: "History" })).toBeNull();
		expect(screen.queryByTestId("log-view")).toBeNull();
	});
});
