// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { BadgeBand } from "./BadgeBand.tsx";
import { BadgeFace } from "./BadgeFace.tsx";
import { BadgeName, nameLength } from "./BadgeName.tsx";
import { BadgePage } from "./BadgePage.tsx";

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function stubReducedMotion(isReduced: boolean): void {
	vi.stubGlobal("matchMedia", () => ({
		matches: isReduced,
		addEventListener: () => null,
		removeEventListener: () => null,
	}));
}

function swingOf(container: HTMLElement): number {
	const swing = container.querySelector<HTMLElement>("[class*=swing]");
	return Math.abs(Number.parseFloat(swing?.style.transform.slice(7) ?? ""));
}

function sideOf(text: string): HTMLElement {
	const side = screen.getByText(text).closest<HTMLElement>("[class*=side]");
	if (!side) {
		throw new Error(`no side around ${text}`);
	}
	return side;
}

describe("BadgePage sides", () => {
	test("the side that does not show is inert", () => {
		stubReducedMotion(true);
		const { unmount } = render(() => (
			<BadgePage
				front={<p>Front side</p>}
				back={<p>Back side</p>}
				isTurned={false}
			/>
		));
		expect(sideOf("Front side").hasAttribute("inert")).toBe(false);
		expect(sideOf("Back side").hasAttribute("inert")).toBe(true);
		unmount();
	});

	test("turning swaps which side is inert", () => {
		stubReducedMotion(true);
		const { unmount } = render(() => (
			<BadgePage
				front={<p>Front side</p>}
				back={<p>Back side</p>}
				isTurned={true}
			/>
		));
		expect(sideOf("Front side").hasAttribute("inert")).toBe(true);
		expect(sideOf("Back side").hasAttribute("inert")).toBe(false);
		unmount();
	});

	test("after a turn, focus moves to the marked heading on the shown side", () => {
		stubReducedMotion(true);
		const [turned, setTurned] = createSignal(false);
		render(() => (
			<BadgePage
				front={<p>Front side</p>}
				back={
					<h1 tabIndex={-1} data-badge-focus="">
						Check your email
					</h1>
				}
				isTurned={turned()}
			/>
		));
		expect(document.activeElement).not.toBe(
			screen.getByText("Check your email")
		);
		setTurned(true);
		expect(document.activeElement).toBe(
			screen.getByText("Check your email")
		);
	});

	test("no arrival frames under reduced motion", () => {
		stubReducedMotion(true);
		const frame = vi.spyOn(globalThis, "requestAnimationFrame");
		const { unmount } = render(() => <BadgePage front={<p>Front</p>} />);
		expect(frame).not.toHaveBeenCalled();
		unmount();
	});

	test("the animation frame is cancelled on unmount", () => {
		stubReducedMotion(false);
		vi.stubGlobal("requestAnimationFrame", () => 42);
		const cancel = vi.spyOn(globalThis, "cancelAnimationFrame");
		const { unmount } = render(() => <BadgePage front={<p>Front</p>} />);
		unmount();
		expect(cancel).toHaveBeenCalledWith(42);
	});
});

describe("the arrival on the page", () => {
	/** Runs the page's animation frames by hand, 16 ms apart. */
	function runFrames(count: number) {
		let now = performance.now();
		for (let frame = 0; frame < count; frame += 1) {
			const next = frames.shift();
			if (!next) return;
			now += 16;
			next(now);
		}
	}
	let frames: FrameRequestCallback[] = [];

	beforeEach(() => {
		frames = [];
		vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) =>
			frames.push(run)
		);
		vi.stubGlobal("cancelAnimationFrame", () => {
			frames = [];
		});
	});
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	test("the loop stops once the badge hangs still, straight", () => {
		const { container } = render(() => <BadgePage front={<p>front</p>} />);
		runFrames(1000);
		expect(frames).toHaveLength(0);
		expect(swingOf(container)).toBe(0);
	});

	test("focus in a field calms the swing", () => {
		const { container } = render(() => (
			<BadgePage front={<input aria-label="field" />} />
		));
		runFrames(45);
		expect(swingOf(container)).toBeGreaterThan(0.02);
		fireEvent.focusIn(screen.getByLabelText("field"));
		runFrames(65);
		expect(swingOf(container)).toBeLessThan(0.01);
	});
});

describe("BadgeBand", () => {
	test("busy shows a spinner and marks the band aria-busy", () => {
		render(() => <BadgeBand isBusy={true}>Get the Wi-Fi</BadgeBand>);
		const band = screen.getByRole("button", { name: /Get the Wi-Fi/ });
		expect(band.getAttribute("aria-busy")).toBe("true");
		expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
	});

	test("idle has no spinner and no aria-busy", () => {
		render(() => <BadgeBand>Get the Wi-Fi</BadgeBand>);
		const band = screen.getByRole("button", { name: "Get the Wi-Fi" });
		expect(band.hasAttribute("aria-busy")).toBe(false);
		expect(screen.queryByRole("status")).toBeNull();
	});
});

describe("nameLength", () => {
	test("counts the characters; an empty field is as long as its placeholder", () => {
		expect(nameLength("Ada")).toBe(3);
		expect(nameLength("")).toBe(10);
	});
});

describe("BadgeName and BadgeFace", () => {
	test("the name is labelled for screen readers and sized by its length", () => {
		render(() => (
			<BadgeFace event="Founders’ demo night">
				<BadgeName
					label="First name"
					kind="name"
					value={"x".repeat(15)}
					placeholder="First name"
					autocomplete="given-name"
					onValueChange={() => null}
				/>
			</BadgeFace>
		));
		const input = screen.getByLabelText("First name");
		expect(input.getAttribute("autocomplete")).toBe("given-name");
		expect(
			input
				.closest<HTMLElement>("[class*=field]")
				?.style.getPropertyValue("--badge-name-length")
		).toBe("15");
	});

	test("an invalid field shows its error text by id", () => {
		render(() => (
			<BadgeName
				label="Email"
				kind="mail"
				value="ada@"
				placeholder="you@example.com"
				autocomplete="email"
				invalid={true}
				errorId="mail-error"
				errorText="Enter a valid email address."
				onValueChange={() => null}
			/>
		));
		const error = screen.getByText("Enter a valid email address.");
		expect(error.id).toBe("mail-error");
	});
});
