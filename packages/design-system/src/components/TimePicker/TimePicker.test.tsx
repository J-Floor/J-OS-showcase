import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { err } from "neverthrow";
import { createSignal } from "solid-js";
import { expectTypeOf, vi } from "vitest";

import {
	clearSegment,
	flush,
	segment,
	segmentText,
	typeInto,
} from "../../test/segments.ts";

import { TimePicker } from "./TimePicker.tsx";
import type { TimeGranularity } from "./timeValue.ts";

test("TimeGranularity is the machine's time-of-day granularities", () => {
	expectTypeOf<TimeGranularity>().toEqualTypeOf<"minute" | "second">();
});

/**
 * Simulate a user adjusting a segment's value, like arrowing a spinbutton.
 * Uses a real `.focus()` call (not `fireEvent.focus`, which dispatches a
 * synthetic focus event without moving `document.activeElement`) — the
 * date-input machine resolves the active segment off real DOM focus.
 */
function adjust(
	element: HTMLElement,
	key: "ArrowUp" | "ArrowDown" = "ArrowUp"
) {
	element.focus();
	fireEvent.keyDown(element, { key });
}

test("renders exactly the hour and minute editable segments", () => {
	const { container } = render(() => <TimePicker label="Start" />);
	const editable = container.querySelectorAll(
		'[data-part="segment"][data-editable]'
	);
	expect(editable).toHaveLength(2);
	expect(segment("hour")).toBeInTheDocument();
	expect(segment("minute")).toBeInTheDocument();
});

test("renders the label and the schedule icon", () => {
	render(() => <TimePicker label="Start" />);
	expect(screen.getByText("Start")).toBeInTheDocument();
	expect(screen.getByText("schedule")).toBeInTheDocument();
});

test("a controlled value renders the matching segment values", () => {
	render(() => <TimePicker label="Start" value="14:05" />);
	expect(segment("hour")).toHaveAttribute("data-value", "14");
	expect(segment("minute")).toHaveAttribute("data-value", "5");
});

test("building a time by adjusting both segments fires onValueChange with an HH:MM string", async () => {
	let value: string | null | undefined;
	render(() => (
		<TimePicker label="Start" onValueChange={(next) => (value = next)} />
	));

	// Neither segment has a value yet — adjusting one alone must not commit.
	adjust(segment("hour"));
	await waitFor(() => {
		expect(segment("hour")).not.toHaveAttribute("data-placeholder-shown");
	});
	expect(value).toBeUndefined();

	// Once both segments have a value, the field commits.
	adjust(segment("minute"));
	await waitFor(() => {
		expect(value).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/);
	});
});

test("clearing every segment fires onValueChange with null", async () => {
	let value: string | null | undefined;
	render(() => (
		<TimePicker
			label="Start"
			value="09:30"
			onValueChange={(next) => (value = next)}
		/>
	));

	segment("hour").focus();
	fireEvent.keyDown(segment("hour"), { key: "Backspace" });
	await waitFor(() => {
		expect(segment("hour")).toHaveAttribute("data-placeholder-shown");
	});
	// Backspace on a 2-digit segment peels off one digit at a time (unlike the
	// hour segment, which clears fully in one press) — two presses to empty it.
	segment("minute").focus();
	fireEvent.keyDown(segment("minute"), { key: "Backspace" });
	fireEvent.keyDown(segment("minute"), { key: "Backspace" });

	await waitFor(() => {
		expect(value).toBeNull();
	});
});

test("a value outside minTime/maxTime marks the field invalid instead of being clamped", () => {
	const { container } = render(() => (
		<TimePicker
			label="Start"
			value="20:00"
			minTime="09:00"
			maxTime="18:00"
		/>
	));
	// The out-of-window value is still shown (not clamped) …
	expect(segment("hour")).toHaveAttribute("data-value", "20");
	// … and the field reports itself invalid via an error message.
	const errorText = container.querySelector('[data-part="error-text"]');
	expect(errorText).toHaveTextContent(/./);
});

test("typing an out-of-window time against a static controlled value marks the field invalid", async () => {
	// Regression guard: for a controlled instance the ark machine's own
	// `value` stays pinned to the (unchanging) `value` prop, so an in-progress
	// out-of-range edit — deliberately never propagated back — must still be
	// visible via TimePicker's own attempted-value tracking, not just via
	// `dateInput().value`.
	const { container } = render(() => (
		<TimePicker label="Start" value="12:00" minTime="09:00" />
	));

	adjust(segment("hour"), "ArrowDown"); // 12 -> 11, still in range
	adjust(segment("hour"), "ArrowDown");
	adjust(segment("hour"), "ArrowDown");
	adjust(segment("hour"), "ArrowDown"); // 08:00 — now out of range

	await waitFor(() => {
		expect(
			container.querySelector('[data-part="error-text"]')
		).toHaveTextContent(/./);
	});
});

test("a value inside minTime/maxTime is not marked invalid", () => {
	const { container } = render(() => (
		<TimePicker
			label="Start"
			value="12:00"
			minTime="09:00"
			maxTime="18:00"
		/>
	));
	expect(
		container.querySelector('[data-part="error-text"]')
	).not.toBeInTheDocument();
});

test("a custom errorText overrides the default out-of-range message", () => {
	const { container } = render(() => (
		<TimePicker
			label="Start"
			value="20:00"
			maxTime="18:00"
			errorText="Too late"
		/>
	));
	expect(
		container.querySelector('[data-part="error-text"]')
	).toHaveTextContent("Too late");
});

test("the range error describes the segment group", () => {
	render(() => (
		<TimePicker
			label="Start"
			value="20:00"
			minTime="09:00"
			maxTime="18:00"
		/>
	));
	expect(
		screen.getByRole("group", { name: "Start" })
	).toHaveAccessibleDescription("This time is outside the allowed range.");
});

test("a click on the icon focuses the first segment", () => {
	render(() => <TimePicker label="Start" />);
	const segments = document.querySelectorAll<HTMLElement>(
		'[data-part="segment"][data-editable]'
	);
	fireEvent.click(screen.getByText("schedule"));
	expect(segments[0]).toHaveFocus();
});

test("a click on a segment keeps that segment focused", () => {
	render(() => <TimePicker label="Start" />);
	const segments = document.querySelectorAll<HTMLElement>(
		'[data-part="segment"][data-editable]'
	);
	segments[1].focus();
	fireEvent.click(segments[1]);
	expect(segments[1]).toHaveFocus();
});

test("the segment group is named by the label", () => {
	render(() => <TimePicker label="Start" value="09:00" />);
	expect(screen.getByRole("group", { name: "Start" })).toBeInTheDocument();
});

test("the error text describes the segment group", () => {
	render(() => (
		<TimePicker
			label="Start"
			value="09:00"
			invalid
			errorText="Too early."
		/>
	));
	expect(
		screen.getByRole("group", { name: "Start" })
	).toHaveAccessibleDescription("Too early.");
});

test("the helper text describes the segment group while valid", () => {
	render(() => (
		<TimePicker label="Start" value="09:00" helperText="24-hour clock." />
	));
	expect(
		screen.getByRole("group", { name: "Start" })
	).toHaveAccessibleDescription("24-hour clock.");
});

function typeTime(hour: string, minute: string): void {
	typeInto("hour", hour);
	typeInto("minute", minute);
}

describe("onCommit", () => {
	test("typing a full time commits once, on group blur, not per segment", async () => {
		const onCommit = vi.fn();
		render(() => (
			<>
				<TimePicker label="Start" value="08:00" onCommit={onCommit} />
				<button type="button">elsewhere</button>
			</>
		));
		typeTime("09", "30");
		expect(onCommit).not.toHaveBeenCalled();
		screen.getByRole("button", { name: "elsewhere" }).focus();
		await flush();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith("09:30", undefined);
	});

	test("Enter commits the typed time", async () => {
		const onCommit = vi.fn();
		render(() => (
			<TimePicker label="Start" value="08:00" onCommit={onCommit} />
		));
		typeTime("09", "30");
		fireEvent.keyDown(document.activeElement ?? document.body, {
			key: "Enter",
		});
		await flush();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith("09:30", undefined);
	});

	test("an incomplete entry reverts on blur and commits nothing", async () => {
		const onCommit = vi.fn();
		render(() => (
			<>
				<TimePicker label="Start" value="09:30" onCommit={onCommit} />
				<button type="button">elsewhere</button>
			</>
		));
		clearSegment("hour");
		screen.getByRole("button", { name: "elsewhere" }).focus();
		await waitFor(() => {
			expect(segmentText("hour")).toBe("09");
		});
		expect(onCommit).not.toHaveBeenCalled();
		await waitFor(() => {
			expect(screen.getByText("Enter a full time.")).toBeInTheDocument();
		});
	});

	test("the clear button commits null", async () => {
		const onCommit = vi.fn();
		render(() => (
			<TimePicker
				label="Start"
				value="09:30"
				allowClearing
				onCommit={onCommit}
			/>
		));
		fireEvent.click(screen.getByRole("button", { name: "Clear" }));
		await flush();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(null, undefined);
	});

	test("a required picker has no clear button", () => {
		render(() => (
			<TimePicker
				label="Start"
				value="09:30"
				required
				allowClearing
				onCommit={vi.fn()}
			/>
		));
		expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
	});

	test("a controlled null clears the time shown", async () => {
		const [value, setValue] = createSignal<string | null>("09:30");
		render(() => (
			<TimePicker label="Start" value={value()} onCommit={vi.fn()} />
		));
		setValue(null);
		await waitFor(() => {
			expect(segment("hour")).toHaveAttribute("data-placeholder-shown");
		});
	});
});

describe("an unset value", () => {
	test("a missing value shows the empty time", () => {
		render(() => <TimePicker label="Start" />);
		expect(segment("hour")).toHaveAttribute("data-placeholder-shown");
	});

	test("an undefined value after a set one clears the time shown", async () => {
		const [value, setValue] = createSignal<string | undefined>("09:30");
		render(() => <TimePicker label="Start" value={value()} />);
		setValue(undefined);
		await waitFor(() => {
			expect(segment("hour")).toHaveAttribute("data-placeholder-shown");
		});
	});
});

test("a consumer label id names the segment group", () => {
	render(() => (
		<TimePicker
			label="Start"
			value="09:00"
			ids={{ label: "start-label" }}
		/>
	));
	expect(screen.getByText("Start")).toHaveAttribute("id", "start-label");
	expect(screen.getByRole("group", { name: "Start" })).toHaveAttribute(
		"aria-labelledby",
		"start-label"
	);
});

describe("segment edits the field did not report", () => {
	test("Escape drops a pending digit: blur after it commits nothing", async () => {
		const onCommit = vi.fn();
		render(() => (
			<>
				<TimePicker label="Start" value="09:30" onCommit={onCommit} />
				<button type="button">elsewhere</button>
			</>
		));
		typeInto("hour", "1");
		fireEvent.keyDown(segment("hour"), { key: "Escape" });
		screen.getByRole("button", { name: "elsewhere" }).focus();
		await waitFor(() => {
			expect(segmentText("hour")).toBe("09");
		});
		expect(onCommit).not.toHaveBeenCalled();
		expect(screen.queryByText("Enter a full time.")).toBeNull();
	});

	test("Escape restores a cleared segment: blur after it commits nothing", async () => {
		const onCommit = vi.fn();
		render(() => (
			<>
				<TimePicker label="Start" value="09:30" onCommit={onCommit} />
				<button type="button">elsewhere</button>
			</>
		));
		clearSegment("minute");
		fireEvent.keyDown(segment("minute"), { key: "Escape" });
		screen.getByRole("button", { name: "elsewhere" }).focus();
		await waitFor(() => {
			expect(segmentText("minute")).toBe("30");
		});
		expect(onCommit).not.toHaveBeenCalled();
	});

	test("a partial entry on an empty field reverts its digits", async () => {
		const onCommit = vi.fn();
		render(() => (
			<>
				<TimePicker label="Start" value={null} onCommit={onCommit} />
				<button type="button">elsewhere</button>
			</>
		));
		typeInto("hour", "09");
		screen.getByRole("button", { name: "elsewhere" }).focus();
		await waitFor(() => {
			expect(segmentText("hour")).toBe("––");
		});
		await waitFor(() => {
			expect(screen.getByText("Enter a full time.")).toBeInTheDocument();
		});
		expect(onCommit).not.toHaveBeenCalled();
	});

	test("an out-of-window entry reverts on blur, and its range error goes with it", async () => {
		const onCommit = vi.fn();
		render(() => (
			<>
				<TimePicker
					label="Start"
					value="09:00"
					minTime="08:00"
					maxTime="10:00"
					onCommit={onCommit}
				/>
				<button type="button">elsewhere</button>
			</>
		));
		typeInto("hour", "12");
		await waitFor(() => {
			expect(
				screen.getByText("This time is outside the allowed range.")
			).toBeInTheDocument();
		});
		screen.getByRole("button", { name: "elsewhere" }).focus();
		await waitFor(() => {
			expect(segmentText("hour")).toBe("09");
		});
		expect(
			screen.queryByText("This time is outside the allowed range.")
		).toBeNull();
		expect(onCommit).not.toHaveBeenCalled();
	});

	test("a refused save reverts the field to the committed value", async () => {
		const onCommit = vi.fn(() => Promise.resolve(err({ message: "No." })));
		render(() => (
			<>
				<TimePicker label="Start" value="09:30" onCommit={onCommit} />
				<button type="button">elsewhere</button>
			</>
		));
		typeTime("10", "45");
		screen.getByRole("button", { name: "elsewhere" }).focus();
		await waitFor(() => {
			expect(onCommit).toHaveBeenCalledOnce();
		});
		await waitFor(() => {
			expect(segmentText("hour")).toBe("09");
		});
	});

	test("a required field left blank reports Required and commits nothing", async () => {
		const onCommit = vi.fn();
		render(() => (
			<>
				<TimePicker label="Start" required onCommit={onCommit} />
				<button type="button">elsewhere</button>
			</>
		));
		segment("hour").focus();
		fireEvent.keyDown(segment("hour"), { key: "Backspace" });
		screen.getByRole("button", { name: "elsewhere" }).focus();
		await waitFor(() => {
			expect(screen.getByText("Required.")).toBeInTheDocument();
		});
		expect(onCommit).not.toHaveBeenCalled();
	});

	test("a changed resetKey commits the dirty draft under the key it began on", async () => {
		const onCommit = vi.fn();
		const [key, setKey] = createSignal("r1");
		render(() => (
			<TimePicker
				label="Start"
				value="09:30"
				resetKey={key()}
				onCommit={onCommit}
			/>
		));
		typeTime("10", "45");
		await flush();
		setKey("r2");
		await flush();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith("10:45", "r1");
	});

	test("unmounting a dirty field commits its draft", async () => {
		const onCommit = vi.fn();
		const { unmount } = render(() => (
			<TimePicker label="Start" value="09:30" onCommit={onCommit} />
		));
		typeTime("10", "45");
		await flush();
		unmount();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith("10:45", undefined);
	});
});
