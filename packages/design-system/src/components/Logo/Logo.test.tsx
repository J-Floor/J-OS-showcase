import { render, screen } from "@solidjs/testing-library";
import { createSignal } from "solid-js";

import { Logo, logoFrameMetrics } from "./Logo.tsx";

function parts(container: HTMLElement): (string | undefined)[] {
	return [...container.querySelectorAll<HTMLElement>("[data-logo-part]")].map(
		(part) => part.dataset.logoPart
	);
}

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

test("the full logo renders the frame and the J as separate parts", () => {
	const { container } = render(() => <Logo />);
	expect(parts(container)).toEqual(["frame", "mark"]);
});

test("the monogram renders the J as the mark part", () => {
	const { container } = render(() => <Logo variant="monogram" />);
	expect(parts(container)).toEqual(["mark"]);
});

test("with a title, the split logo is one accessible image", () => {
	render(() => <Logo title="J floor" />);
	const images = screen.getAllByRole("img");
	expect(images).toHaveLength(1);
	expect(images[0]).toHaveAccessibleName("J floor");
	expect(images[0]).not.toHaveAttribute("aria-hidden");
});

test("without a title, the split logo stays decorative", () => {
	const { container } = render(() => <Logo progress={0} />);
	const root = container.firstElementChild;
	expect(root).toHaveAttribute("aria-hidden", "true");
	expect(screen.queryAllByRole("img", { hidden: true })).toHaveLength(0);
});

test("logoFrameMetrics scales the frame's stroke and corner to its rendered size", () => {
	const frame = document.createElement("span");
	vi.spyOn(frame, "getBoundingClientRect").mockReturnValue({
		height: 592,
	} as DOMRect);
	expect(logoFrameMetrics(frame)).toEqual({ stroke: 19.36, corner: 12.9 });
});

test("controlled: each part masks itself with its own clip", () => {
	const { container } = render(() => <Logo progress={0} />);
	const ids = [...container.querySelectorAll("clipPath")].map(
		(clip) => clip.id
	);
	expect(ids).toHaveLength(2);
	expect(new Set(ids).size).toBe(2);
	for (const id of ids) {
		expect(
			container.querySelector(`[clip-path="url(#${id})"]`)
		).not.toBeNull();
	}
});

test("controlled progress moves both masks and the top edge in place", () => {
	vi.useFakeTimers();
	const [progress, setProgress] = createSignal(0);
	const { container } = render(() => <Logo progress={progress()} />);
	const clips = container.querySelectorAll("defs rect");
	const edge = container.querySelector("svg > rect");
	expect(clips).toHaveLength(2);
	for (const fraction of [0, 0.25, 0.62, 0.85, 1]) {
		setProgress(fraction);
		vi.advanceTimersByTime(800);
		for (const clip of clips) {
			expect(clip).toHaveAttribute("y", String(296 * (1 - fraction)));
			expect(clip).toBeInTheDocument();
		}
		expect(edge).toHaveAttribute("y", String(286 * (1 - fraction)));
		expect(edge).toBeInTheDocument();
	}
});

test("a fast target still takes the full reveal and completes once without matchMedia", () => {
	vi.useFakeTimers();
	vi.stubGlobal("matchMedia", undefined);
	const done = vi.fn();
	const [value, setValue] = createSignal(1);
	render(() => <Logo progress={value()} onComplete={done} />);
	vi.advanceTimersByTime(699);
	expect(done).not.toHaveBeenCalled();
	vi.advanceTimersByTime(40);
	expect(done).toHaveBeenCalledTimes(1);
	setValue(0);
	setValue(1);
	vi.advanceTimersByTime(900);
	expect(done).toHaveBeenCalledTimes(1);
});

test("a long pause earns no progress and unmount cancels the next frame", () => {
	vi.useFakeTimers();
	const done = vi.fn();
	const [value, setValue] = createSignal(0.5);
	const { container, unmount } = render(() => (
		<Logo progress={value()} onComplete={done} />
	));
	function clipPosition() {
		return Number(container.querySelector("defs rect")?.getAttribute("y"));
	}
	vi.advanceTimersByTime(5000);
	setValue(0.2);
	expect(clipPosition()).toBe(148);
	setValue(1);
	vi.advanceTimersByTime(32);
	expect(clipPosition()).toBeLessThan(148);
	expect(clipPosition()).toBeGreaterThan(120);
	unmount();
	expect(vi.getTimerCount()).toBe(0);
	vi.advanceTimersByTime(900);
	expect(done).not.toHaveBeenCalled();
});

test("reduced motion follows milestones immediately and static logos schedule nothing", () => {
	vi.useFakeTimers();
	vi.stubGlobal("matchMedia", () => ({ matches: true }));
	const done = vi.fn();
	const [value, setValue] = createSignal(0.5);
	const { container } = render(() => (
		<>
			<Logo />
			<Logo progress={value()} onComplete={done} />
		</>
	));
	expect(container.querySelector("defs rect")).toHaveAttribute("y", "148");
	expect(done).not.toHaveBeenCalled();
	setValue(1);
	expect(done).toHaveBeenCalledTimes(1);
	expect(vi.getTimerCount()).toBe(0);
});

test("replacing a full target during growth waits for the new page", () => {
	vi.useFakeTimers();
	const done = vi.fn();
	const [value, setValue] = createSignal(1);
	const { container } = render(() => (
		<Logo progress={value()} onComplete={done} />
	));
	vi.advanceTimersByTime(96);
	setValue(0.55);
	vi.advanceTimersByTime(900);
	expect(done).not.toHaveBeenCalled();
	expect(container.querySelector("defs rect")).toHaveAttribute(
		"y",
		String(296 * (1 - 0.55))
	);
	setValue(1);
	vi.advanceTimersByTime(700);
	expect(done).toHaveBeenCalledTimes(1);
});

test.each([0, 192])(
	"time hidden after %i visible ms never advances the reveal",
	(visibleMs) => {
		vi.useFakeTimers();
		const visibility = vi
			.spyOn(document, "visibilityState", "get")
			.mockReturnValue(visibleMs === 0 ? "hidden" : "visible");
		const done = vi.fn();
		const { container } = render(() => (
			<Logo progress={1} onComplete={done} />
		));
		vi.advanceTimersByTime(visibleMs);
		const mask = container.querySelector("defs rect");
		const before = mask?.getAttribute("y");
		if (visibleMs > 0) {
			visibility.mockReturnValue("hidden");
			document.dispatchEvent(new Event("visibilitychange"));
		}
		vi.advanceTimersByTime(5000);
		expect(mask?.getAttribute("y")).toBe(before);
		expect(vi.getTimerCount()).toBe(0);
		visibility.mockReturnValue("visible");
		document.dispatchEvent(new Event("visibilitychange"));
		vi.advanceTimersByTime(699 - visibleMs);
		expect(done).not.toHaveBeenCalled();
		vi.advanceTimersByTime(40);
		expect(done).toHaveBeenCalledTimes(1);
	}
);

test("only advancing logos listen for visibility and unmount releases the listener", () => {
	vi.useFakeTimers();
	const add = vi.spyOn(document, "addEventListener");
	const remove = vi.spyOn(document, "removeEventListener");
	render(() => <Logo />);
	expect(add).not.toHaveBeenCalledWith(
		"visibilitychange",
		expect.any(Function)
	);
	const { unmount } = render(() => <Logo progress={1} />);
	const listeners = add.mock.calls.filter(
		([type]) => type === "visibilitychange"
	);
	expect(listeners).toHaveLength(1);
	unmount();
	expect(remove).toHaveBeenCalledWith("visibilitychange", listeners[0]?.[1]);
});
