// @vitest-environment happy-dom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import { okAsync } from "neverthrow";
import { afterEach, expect, test, vi } from "vitest";

import type { Doc } from "../../../../convex/_generated/dataModel";
import { flush } from "../../../../test-stubs/uiHelpers.ts";

import { AccessUntilControl } from "./AccessUntilControl.tsx";

const { confirmMock, extendWindowMock } = vi.hoisted(() => ({
	confirmMock: vi.fn(),
	extendWindowMock: vi.fn(() => okAsync(undefined)),
}));

vi.mock("../actions/triage.ts", () => ({
	useTriage: () => ({ extendWindow: extendWindowMock }),
}));

vi.mock("../../../shared/confirm.tsx", () => ({
	useConfirm: () => confirmMock,
}));

afterEach(() => {
	cleanup();
	confirmMock.mockReset();
	extendWindowMock.mockClear();
});

// 2027-06-01, in the site timezone's day: the field shows 2027 in its year.
const UNTIL = Date.parse("2027-06-01T12:00:00Z");

function renderControl() {
	render(() => (
		<>
			<AccessUntilControl
				personId={"p1" as Doc<"people">["_id"]}
				value={UNTIL}
				name="Gia Guest"
			/>
			<button type="button">elsewhere</button>
		</>
	));
}

/** Moves focus out of the date's segments, which is what commits the date. */
function leaveDate(): void {
	screen.getByRole("button", { name: "elsewhere" }).focus();
}

function segment(type: string): HTMLElement {
	const element = document.querySelector<HTMLElement>(
		`[data-part="segment"][data-editable][data-type="${type}"]`
	);
	if (!element) throw new Error(`segment "${type}" not found`);
	return element;
}

/** Types each character into a segment the way the date field receives it. */
function typeInto(type: string, text: string): void {
	const element = segment(type);
	element.focus();
	for (const char of text) {
		fireEvent(
			element,
			new InputEvent("beforeinput", {
				data: char,
				inputType: "insertText",
				bubbles: true,
				cancelable: true,
			})
		);
	}
}

test("typing a full date does not open the confirm until the group blurs", async () => {
	confirmMock.mockResolvedValue(false);
	renderControl();
	typeInto("day", "02");
	typeInto("month", "07");
	typeInto("year", "2028");
	await flush();
	expect(confirmMock).not.toHaveBeenCalled();
	leaveDate();
	await waitFor(() => {
		expect(confirmMock).toHaveBeenCalledTimes(1);
	});
});

test("an incomplete date never opens the confirm", async () => {
	confirmMock.mockResolvedValue(false);
	renderControl();
	// The year still holds the window's 2027: clear it, so the date is partial.
	segment("year").focus();
	for (let press = 0; press < 4; press++) {
		fireEvent.keyDown(segment("year"), { key: "Backspace" });
	}
	typeInto("day", "02");
	typeInto("month", "07");
	leaveDate();
	await flush();
	expect(confirmMock).not.toHaveBeenCalled();
});

test("cancelling the confirm shows the old date again", async () => {
	confirmMock.mockResolvedValue(false);
	renderControl();
	typeInto("day", "02");
	typeInto("month", "07");
	typeInto("year", "2028");
	leaveDate();
	await waitFor(() => {
		expect(confirmMock).toHaveBeenCalledTimes(1);
	});
	await waitFor(() => {
		expect(segment("year").textContent).toBe("2027");
	});
	expect(extendWindowMock).not.toHaveBeenCalled();
});
