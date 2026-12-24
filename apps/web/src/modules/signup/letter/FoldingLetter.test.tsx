// @vitest-environment happy-dom
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SheetBox } from "../submissionMachine.ts";

import { foldLetter } from "./foldGeometry.ts";
import { FoldingLetter } from "./FoldingLetter.tsx";

// The real geometry, with a spy so one test can make it report "no size".
vi.mock("./foldGeometry.ts", async (importOriginal) => {
	const actual = await importOriginal<typeof import("./foldGeometry.ts")>();
	return { ...actual, foldLetter: vi.fn(actual.foldLetter) };
});

/** The letter sits here on screen when it is accepted. */
const SHEET: SheetBox = { left: 100, top: 200, width: 400, height: 1000 };
/** 1000 tall over 400 wide is 1000 / (400 * 0.52) rounded: five panels. */
const PANELS = 5;
/** The envelope the page measures: 640 wide, 400 tall. */
const ENVELOPE = {
	left: 0,
	top: 144,
	width: 640,
	height: 400,
	x: 0,
	y: 144,
	right: 640,
	bottom: 544,
	toJSON: () => ({}),
} as DOMRect;
/** The turn's length, and the fallback: TURN_MS + SLACK_MS in FoldingLetter.tsx. */
const TURN_MS = 4400;
const GIVE_UP_AFTER_MS = TURN_MS + 1500;

function setReducedMotion(isReduced: boolean): void {
	window.matchMedia = vi.fn((query: string) => ({
		matches: isReduced,
		media: query,
		onchange: null,
		addListener: vi.fn(),
		removeListener: vi.fn(),
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
		dispatchEvent: vi.fn(),
	}));
}

function renderFolding(onFolded = vi.fn()) {
	const view = render(() => (
		<FoldingLetter
			sheet={SHEET}
			letter={() => <p>LETTER</p>}
			envelope={<p>Address</p>}
			onFolded={onFolded}
		/>
	));
	return { ...view, onFolded };
}

/** The turn is the envelope's parent of the front, which holds the address. */
function turnElement(): HTMLElement {
	const address = screen.getByText("Address");
	const turn = address.parentElement?.parentElement;
	if (!turn) throw new Error("no turn element");
	return turn;
}

beforeEach(() => {
	vi.useFakeTimers();
	setReducedMotion(false);
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
		ENVELOPE
	);
	vi.spyOn(window, "scrollTo").mockImplementation(() => null);
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("FoldingLetter", () => {
	it("draws one copy of the letter per panel, all inside an inert, aria-hidden part", () => {
		renderFolding();

		const copies = screen.getAllByText("LETTER");
		expect(copies).toHaveLength(PANELS);
		for (const copy of copies) {
			expect(copy.closest("[inert]")).not.toBeNull();
			expect(copy.closest('[aria-hidden="true"]')).not.toBeNull();
		}
	});

	it("leaves the envelope passed in live: not inert and in the accessibility tree", () => {
		renderFolding();

		const address = screen.getByText("Address");
		expect(address.closest("[inert]")).toBeNull();
		expect(address.closest('[aria-hidden="true"]')).toBeNull();
	});

	it("runs onFolded when the turn ends, not when a child's animation ends", () => {
		const { onFolded } = renderFolding();

		screen
			.getAllByText("LETTER")[0]
			.dispatchEvent(new Event("animationend", { bubbles: true }));
		expect(onFolded).not.toHaveBeenCalled();

		turnElement().dispatchEvent(
			new Event("animationend", { bubbles: true })
		);
		expect(onFolded).toHaveBeenCalledTimes(1);
	});

	it("runs onFolded after the timeout when no animation event comes", () => {
		const { onFolded } = renderFolding();

		vi.advanceTimersByTime(GIVE_UP_AFTER_MS - 1);
		expect(onFolded).not.toHaveBeenCalled();

		vi.advanceTimersByTime(1);
		expect(onFolded).toHaveBeenCalledTimes(1);
	});

	it("runs onFolded only once when the turn ends twice and the timeout passes", () => {
		const { onFolded } = renderFolding();

		turnElement().dispatchEvent(
			new Event("animationend", { bubbles: true })
		);
		turnElement().dispatchEvent(
			new Event("animationend", { bubbles: true })
		);
		vi.advanceTimersByTime(TURN_MS * 3);

		expect(onFolded).toHaveBeenCalledTimes(1);
	});

	it("runs onFolded at once with reduced motion", () => {
		setReducedMotion(true);
		const { onFolded } = renderFolding();

		expect(onFolded).toHaveBeenCalledTimes(1);
		// No copy of the letter mounts at all.
		expect(screen.queryAllByText("LETTER")).toHaveLength(0);
		vi.advanceTimersByTime(TURN_MS * 3);
		expect(onFolded).toHaveBeenCalledTimes(1);
	});

	it("calls onFolded at once and draws no panels when there is no geometry", () => {
		vi.mocked(foldLetter).mockReturnValueOnce(undefined);
		const { onFolded } = renderFolding();

		expect(onFolded).toHaveBeenCalledTimes(1);
		expect(screen.queryAllByText("LETTER")).toHaveLength(0);

		vi.advanceTimersByTime(TURN_MS * 3);
		expect(onFolded).toHaveBeenCalledTimes(1);
	});

	it("cleans up the timeout on unmount", () => {
		const { unmount, onFolded } = renderFolding();

		unmount();
		expect(vi.getTimerCount()).toBe(0);

		vi.advanceTimersByTime(TURN_MS * 3);
		expect(onFolded).not.toHaveBeenCalled();
	});
});
