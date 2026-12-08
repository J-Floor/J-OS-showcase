// @vitest-environment happy-dom
import { cleanup, fireEvent, render, waitFor } from "@solidjs/testing-library";
import { afterEach, expect, test, vi } from "vitest";

import { DateField } from "./DateField.tsx";

afterEach(cleanup);

function segment(container: HTMLElement, type: string): HTMLElement {
	const element = container.querySelector<HTMLElement>(
		`[data-part="segment"][data-type="${type}"]`
	);
	if (!element) throw new Error(`${type} segment not found`);
	return element;
}

test("a picked date commits its ms", async () => {
	const onCommit = vi.fn();
	const { container } = render(() => (
		<DateField label="Due" value={null} onCommit={onCommit} />
	));
	const field = container.querySelector<HTMLElement>(
		'[data-part="segment"][data-editable]'
	);
	if (!field) throw new Error("no editable segment");
	field.focus();
	fireEvent.paste(field, {
		clipboardData: {
			getData: () => "2026-03-15",
		} as unknown as DataTransfer,
	});
	fireEvent.keyDown(document.activeElement ?? field, { key: "Enter" });
	await waitFor(() => {
		expect(onCommit.mock.lastCall?.[0]).toBe(Date.parse("2026-03-15"));
	});
});

test("clearing the date commits null", async () => {
	const onCommit = vi.fn();
	const { container } = render(() => (
		<DateField
			label="Due"
			value={Date.parse("2026-03-15")}
			onCommit={onCommit}
		/>
	));
	for (const type of ["day", "month", "year"]) {
		segment(container, type).focus();
		for (let press = 0; press < 4; press += 1) {
			fireEvent.keyDown(segment(container, type), { key: "Backspace" });
		}
	}
	fireEvent.keyDown(document.activeElement ?? container, { key: "Enter" });
	await waitFor(() => {
		expect(onCommit.mock.lastCall?.[0]).toBeNull();
	});
});
