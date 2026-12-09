import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { err } from "neverthrow";
import { createSignal } from "solid-js";
import { vi } from "vitest";

import {
	clearSegment,
	flush,
	segment,
	segmentText,
	typeInto,
} from "../../test/segments.ts";

import { DatePicker } from "./DatePicker.tsx";

const CONTENT = '[data-scope="date-picker"][data-part="content"]';

function content(): HTMLElement | null {
	return document.querySelector<HTMLElement>(CONTENT);
}

function trigger(): HTMLElement {
	const element = document.querySelector<HTMLElement>(
		'[data-scope="date-picker"][data-part="trigger"]'
	);
	if (!element) throw new Error("trigger not found");
	return element;
}

function editableSegmentTypes(container: HTMLElement): (string | null)[] {
	return [
		...container.querySelectorAll('[data-part="segment"][data-editable]'),
	].map((segment) => segment.getAttribute("data-type"));
}

function dayCell(day: number): HTMLElement {
	const cell = [
		...document.querySelectorAll<HTMLElement>(
			'[data-scope="date-picker"][data-part="table-cell-trigger"]'
		),
	].find(
		(element) =>
			element.textContent === String(day) &&
			!element.hasAttribute("data-outside-range")
	);
	if (!cell) throw new Error(`day ${day} not found`);
	return cell;
}

async function open(): Promise<void> {
	fireEvent.click(trigger());
	await waitFor(() => {
		expect(content()).toHaveAttribute("data-state", "open");
	});
}

test("closing keeps the calendar mounted so it can animate out", async () => {
	render(() => <DatePicker label="Due" />);
	await open();
	fireEvent.click(trigger());
	await waitFor(() => {
		expect(content()).toHaveAttribute("data-state", "closed");
	});
	await new Promise((resolve) => setTimeout(resolve, 50));
	expect(content()).toHaveAttribute("data-state", "closed");
});

test("renders helper text", () => {
	render(() => <DatePicker label="Due" helperText="Day it is due" />);
	expect(screen.getByText("Day it is due")).toBeInTheDocument();
});

test("renders error text while invalid", () => {
	render(() => <DatePicker label="Due" invalid errorText="Pick a date" />);
	expect(screen.getByText("Pick a date")).toBeInTheDocument();
});

test("defaults to the day-month-year order", () => {
	const { container } = render(() => <DatePicker label="Due" />);
	expect(editableSegmentTypes(container)).toEqual(["day", "month", "year"]);
});

test("a locale changes the segment order", () => {
	const { container } = render(() => (
		<DatePicker label="Due" locale="en-US" />
	));
	expect(editableSegmentTypes(container)).toEqual(["month", "day", "year"]);
});

test("an ISO value fills the segments", () => {
	render(() => <DatePicker label="Due" value="2026-03-15" />);
	expect(segment("day")).toHaveAttribute("data-value", "15");
	expect(segment("month")).toHaveAttribute("data-value", "3");
	expect(segment("year")).toHaveAttribute("data-value", "2026");
});

test("picking a day reports it as an ISO string", async () => {
	let picked: string | null | undefined;
	render(() => (
		<DatePicker
			label="Due"
			value="2026-03-15"
			onValueChange={(next) => (picked = next)}
		/>
	));
	await open();
	fireEvent.click(dayCell(20));
	await waitFor(() => {
		expect(picked).toBe("2026-03-20");
	});
});

test("minIso and maxIso bound the calendar", async () => {
	render(() => (
		<DatePicker
			label="Due"
			value="2026-03-15"
			minIso="2026-03-10"
			maxIso="2026-03-20"
		/>
	));
	await open();
	expect(dayCell(9)).toHaveAttribute("data-disabled");
	expect(dayCell(10)).not.toHaveAttribute("data-disabled");
	expect(dayCell(20)).not.toHaveAttribute("data-disabled");
	expect(dayCell(21)).toHaveAttribute("data-disabled");
});

test("without a value the field is empty", () => {
	render(() => <DatePicker label="Due" />);
	expect(segment("day")).toHaveAttribute("data-placeholder-shown");
});

test("an unset value after a set one clears the date", async () => {
	const [value, setValue] = createSignal<string | undefined>("2026-03-15");
	render(() => <DatePicker label="Due" value={value()} />);
	expect(segment("day")).toHaveAttribute("data-value", "15");
	setValue(undefined);
	await waitFor(() => {
		expect(segment("day")).toHaveAttribute("data-placeholder-shown");
	});
});

test("the label names the date segments", () => {
	render(() => <DatePicker label="Due" />);
	expect(screen.getByRole("group", { name: "Due" })).toBeInTheDocument();
});

test("clicking the label focuses the first segment", () => {
	const { container } = render(() => <DatePicker label="Due" />);
	fireEvent.click(screen.getByText("Due"));
	expect(document.activeElement).toBe(
		container.querySelector('[data-part="segment"][data-editable]')
	);
});

test("disabled reaches the calendar trigger", () => {
	render(() => <DatePicker label="Due" disabled disabledReason="Locked" />);
	expect(trigger()).toBeDisabled();
});

test("a controlled value set to null clears the date", async () => {
	const [value, setValue] = createSignal<string | null>("2026-03-15");
	render(() => (
		<DatePicker label="Due" value={value()} onValueChange={setValue} />
	));
	expect(segment("day")).toHaveAttribute("data-value", "15");
	setValue(null);
	await waitFor(() => {
		expect(segment("day")).toHaveAttribute("data-placeholder-shown");
	});
});

test("classOverride restyles the label", () => {
	render(() => (
		<DatePicker
			label="Due"
			classOverride={{ labelClass: "custom-label" }}
		/>
	));
	expect(screen.getByText("Due")).toHaveClass("custom-label");
});

test("classOverride restyles the calendar content", async () => {
	render(() => (
		<DatePicker
			label="Due"
			classOverride={{ contentClass: "custom-content" }}
		/>
	));
	await open();
	expect(content()).toHaveClass("custom-content");
});

const EDITABLE_SEGMENT = '[data-part="segment"][data-editable]';

function pickerControl(): HTMLElement {
	const element = document.querySelector<HTMLElement>(
		'[data-scope="date-picker"][data-part="control"]'
	);
	if (!element) throw new Error("control not found");
	return element;
}

test("a click on the control outside the segments focuses the first segment", () => {
	render(() => <DatePicker label="Due" />);
	const segments = document.querySelectorAll<HTMLElement>(EDITABLE_SEGMENT);
	fireEvent.click(pickerControl());
	expect(segments[0]).toHaveFocus();
});

test("a click on a segment keeps that segment focused", () => {
	render(() => <DatePicker label="Due" />);
	const segments = document.querySelectorAll<HTMLElement>(EDITABLE_SEGMENT);
	segments[1].focus();
	fireEvent.click(segments[1]);
	expect(segments[1]).toHaveFocus();
});

test("the segment group is named by the label", () => {
	render(() => <DatePicker label="Due" value="2026-01-01" />);
	expect(screen.getByRole("group", { name: "Due" })).toBeInTheDocument();
});

test("the error text describes the segment group", () => {
	render(() => (
		<DatePicker
			label="Due"
			value="2026-01-01"
			invalid
			errorText="Too late."
		/>
	));
	expect(
		screen.getByRole("group", { name: "Due" })
	).toHaveAccessibleDescription("Too late.");
});

test("the helper text describes the segment group while valid", () => {
	render(() => (
		<DatePicker
			label="Due"
			value="2026-01-01"
			helperText="Day, month, year."
		/>
	));
	expect(
		screen.getByRole("group", { name: "Due" })
	).toHaveAccessibleDescription("Day, month, year.");
});

test("while invalid, the error text replaces the helper text", () => {
	render(() => (
		<DatePicker
			label="Due"
			value="2026-01-01"
			invalid
			helperText="Day, month, year."
			errorText="Pick a real date."
		/>
	));
	expect(screen.queryByText("Day, month, year.")).not.toBeInTheDocument();
	expect(screen.getByText("Pick a real date.")).toBeInTheDocument();
	expect(
		screen.getByRole("group", { name: "Due" })
	).toHaveAccessibleDescription("Pick a real date.");
});

function typeDate(day: string, month: string, year: string): void {
	typeInto("day", day);
	typeInto("month", month);
	typeInto("year", year);
}

describe("onCommit", () => {
	test("typing a full date commits once, on group blur, not per segment", async () => {
		const onCommit = vi.fn();
		render(() => (
			<>
				<DatePicker
					label="Due"
					value="2026-01-01"
					onCommit={onCommit}
				/>
				<button type="button">elsewhere</button>
			</>
		));
		typeDate("15", "03", "2026");
		expect(onCommit).not.toHaveBeenCalled();
		screen.getByRole("button", { name: "elsewhere" }).focus();
		await flush();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(
			"2026-03-15",
			undefined
		);
	});

	test("Enter commits the typed date", async () => {
		const onCommit = vi.fn();
		render(() => (
			<DatePicker label="Due" value="2026-01-01" onCommit={onCommit} />
		));
		typeDate("15", "03", "2026");
		fireEvent.keyDown(document.activeElement ?? document.body, {
			key: "Enter",
		});
		await flush();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(
			"2026-03-15",
			undefined
		);
	});

	test("an incomplete entry reverts on blur and commits nothing", async () => {
		const onCommit = vi.fn();
		render(() => (
			<>
				<DatePicker
					label="Due"
					value="2026-01-01"
					onCommit={onCommit}
				/>
				<button type="button">elsewhere</button>
			</>
		));
		clearSegment("day");
		screen.getByRole("button", { name: "elsewhere" }).focus();
		await waitFor(() => {
			expect(segmentText("day")).toBe("01");
		});
		expect(onCommit).not.toHaveBeenCalled();
		await waitFor(() => {
			expect(screen.getByText("Enter a full date.")).toBeInTheDocument();
		});
	});

	test("a day past the end of the shown month is refused, not clamped", async () => {
		const onCommit = vi.fn();
		render(() => (
			<>
				<DatePicker
					label="Due"
					value="2026-11-15"
					onCommit={onCommit}
				/>
				<button type="button">elsewhere</button>
			</>
		));
		typeDate("31", "11", "2026");
		screen.getByRole("button", { name: "elsewhere" }).focus();
		await waitFor(() => {
			expect(screen.getByText("Enter a full date.")).toBeInTheDocument();
		});
		await waitFor(() => {
			expect(segmentText("day")).toBe("15");
		});
		expect(onCommit).not.toHaveBeenCalled();
	});

	test("the day is kept as typed while the month is typed after it", async () => {
		const onCommit = vi.fn();
		render(() => (
			<>
				<DatePicker
					label="Due"
					value="2026-11-15"
					onCommit={onCommit}
				/>
				<button type="button">elsewhere</button>
			</>
		));
		typeDate("31", "12", "2026");
		screen.getByRole("button", { name: "elsewhere" }).focus();
		await flush();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(
			"2026-12-31",
			undefined
		);
	});

	test("picking a calendar day commits at once, before any blur", async () => {
		const onCommit = vi.fn();
		render(() => (
			<DatePicker label="Due" value="2026-03-15" onCommit={onCommit} />
		));
		fireEvent.click(trigger());
		await waitFor(() => {
			expect(content()).toHaveAttribute("data-state", "open");
		});
		fireEvent.click(dayCell(20));
		await waitFor(() => {
			expect(onCommit).toHaveBeenCalledExactlyOnceWith(
				"2026-03-20",
				undefined
			);
		});
	});

	test("the clear button commits null", async () => {
		const onCommit = vi.fn();
		render(() => (
			<DatePicker
				label="Due"
				value="2026-01-01"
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
			<DatePicker
				label="Due"
				value="2026-01-01"
				required
				allowClearing
				onCommit={vi.fn()}
			/>
		));
		expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
	});
});

describe("segment edits the field did not report", () => {
	test("Escape drops a pending digit: blur after it commits nothing", async () => {
		const onCommit = vi.fn();
		render(() => (
			<>
				<DatePicker
					label="Due"
					value="2026-01-01"
					onCommit={onCommit}
				/>
				<button type="button">elsewhere</button>
			</>
		));
		typeInto("day", "1");
		fireEvent.keyDown(segment("day"), { key: "Escape" });
		screen.getByRole("button", { name: "elsewhere" }).focus();
		await waitFor(() => {
			expect(segmentText("day")).toBe("01");
		});
		expect(onCommit).not.toHaveBeenCalled();
		expect(screen.queryByText("Enter a full date.")).toBeNull();
	});

	test("Escape restores a cleared segment: blur after it commits nothing", async () => {
		const onCommit = vi.fn();
		render(() => (
			<>
				<DatePicker
					label="Due"
					value="2026-01-01"
					onCommit={onCommit}
				/>
				<button type="button">elsewhere</button>
			</>
		));
		clearSegment("day");
		fireEvent.keyDown(segment("day"), { key: "Escape" });
		screen.getByRole("button", { name: "elsewhere" }).focus();
		await waitFor(() => {
			expect(segmentText("day")).toBe("01");
		});
		expect(onCommit).not.toHaveBeenCalled();
	});

	test("a partial entry on an empty field reverts its digits", async () => {
		const onCommit = vi.fn();
		render(() => (
			<>
				<DatePicker label="Due" value={null} onCommit={onCommit} />
				<button type="button">elsewhere</button>
			</>
		));
		typeInto("day", "15");
		screen.getByRole("button", { name: "elsewhere" }).focus();
		await waitFor(() => {
			expect(segmentText("day")).toBe("dd");
		});
		await waitFor(() => {
			expect(screen.getByText("Enter a full date.")).toBeInTheDocument();
		});
		expect(onCommit).not.toHaveBeenCalled();
	});

	test("a refused save reverts the field to the committed value", async () => {
		const onCommit = vi.fn(() => Promise.resolve(err({ message: "No." })));
		render(() => (
			<>
				<DatePicker
					label="Due"
					value="2026-01-01"
					onCommit={onCommit}
				/>
				<button type="button">elsewhere</button>
			</>
		));
		typeDate("15", "03", "2026");
		screen.getByRole("button", { name: "elsewhere" }).focus();
		await waitFor(() => {
			expect(onCommit).toHaveBeenCalledOnce();
		});
		await waitFor(() => {
			expect(segmentText("day")).toBe("01");
		});
	});

	test("a required field left blank reports Required and commits nothing", async () => {
		const onCommit = vi.fn();
		render(() => (
			<>
				<DatePicker label="Due" required onCommit={onCommit} />
				<button type="button">elsewhere</button>
			</>
		));
		segment("day").focus();
		fireEvent.keyDown(segment("day"), { key: "Backspace" });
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
			<DatePicker
				label="Due"
				value="2026-01-01"
				resetKey={key()}
				onCommit={onCommit}
			/>
		));
		typeDate("15", "03", "2026");
		await flush();
		setKey("r2");
		await flush();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith("2026-03-15", "r1");
	});

	test("a keystroke and a resetKey change in the same tick commit to the row typed on", async () => {
		const onCommit = vi.fn();
		const [key, setKey] = createSignal("r1");
		render(() => (
			<DatePicker
				label="Due"
				value="2026-01-01"
				resetKey={key()}
				onCommit={onCommit}
			/>
		));
		typeInto("day", "15");
		typeInto("month", "03");
		typeInto("year", "2026");
		setKey("r2");
		await flush();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith("2026-03-15", "r1");
	});

	test("unmounting a dirty field commits its draft", async () => {
		const onCommit = vi.fn();
		const { unmount } = render(() => (
			<DatePicker label="Due" value="2026-01-01" onCommit={onCommit} />
		));
		typeDate("15", "03", "2026");
		await flush();
		unmount();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(
			"2026-03-15",
			undefined
		);
	});

	describe("input follow-ups", () => {
		test("typing 31 over a stored 30 November is refused, not kept", async () => {
			const onCommit = vi.fn();
			render(() => (
				<>
					<DatePicker
						label="Due"
						value="2026-11-30"
						onCommit={onCommit}
					/>
					<button type="button">elsewhere</button>
				</>
			));
			typeInto("day", "31");
			screen.getByRole("button", { name: "elsewhere" }).focus();
			await waitFor(() => {
				expect(
					screen.getByText("Enter a full date.")
				).toBeInTheDocument();
			});
			await waitFor(() => {
				expect(segmentText("day")).toBe("30");
			});
			expect(onCommit).not.toHaveBeenCalled();
		});

		test("an emptied segment never commits", async () => {
			const onCommit = vi.fn();
			render(() => (
				<>
					<DatePicker
						label="Due"
						value="2026-11-15"
						onCommit={onCommit}
					/>
					<button type="button">elsewhere</button>
				</>
			));
			clearSegment("day");
			screen.getByRole("button", { name: "elsewhere" }).focus();
			await flush();
			await flush();
			expect(onCommit).not.toHaveBeenCalled();
		});

		test("a pasted date over a set date is committed", async () => {
			const onCommit = vi.fn();
			render(() => (
				<>
					<DatePicker
						label="Due"
						value="2026-11-15"
						onCommit={onCommit}
					/>
					<button type="button">elsewhere</button>
				</>
			));
			const paste = new Event("paste", {
				bubbles: true,
				cancelable: true,
			});
			Object.defineProperty(paste, "clipboardData", {
				value: { getData: () => "2026-03-20" },
			});
			segment("day").focus();
			segment("day").dispatchEvent(paste);
			screen.getByRole("button", { name: "elsewhere" }).focus();
			await flush();
			await flush();
			expect(onCommit).toHaveBeenCalledExactlyOnceWith(
				"2026-03-20",
				undefined
			);
		});

		test("a date typed before minIso commits the clamped date", async () => {
			const onCommit = vi.fn();
			render(() => (
				<>
					<DatePicker
						label="Due"
						value="2026-06-10"
						minIso="2026-06-05"
						onCommit={onCommit}
					/>
					<button type="button">elsewhere</button>
				</>
			));
			typeInto("day", "02");
			screen.getByRole("button", { name: "elsewhere" }).focus();
			await flush();
			await flush();
			expect(onCommit).toHaveBeenCalledExactlyOnceWith(
				"2026-06-05",
				undefined
			);
		});

		test("an arrow-key edit commits to the row it was made on", async () => {
			const onCommit = vi.fn();
			const [key, setKey] = createSignal("r1");
			render(() => (
				<DatePicker
					label="Due"
					value="2026-01-01"
					resetKey={key()}
					onCommit={onCommit}
				/>
			));
			segment("day").focus();
			fireEvent.keyDown(segment("day"), { key: "ArrowUp" });
			setKey("r2");
			await flush();
			await flush();
			expect(onCommit).toHaveBeenCalledExactlyOnceWith(
				"2026-01-02",
				"r1"
			);
		});
	});
});
