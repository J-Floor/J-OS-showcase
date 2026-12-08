import { fireEvent, render, screen } from "@solidjs/testing-library";
import { vi } from "vitest";

import { FieldClearButton } from "./FieldClearButton.tsx";

test("renders only while isShown", () => {
	const { unmount } = render(() => (
		<FieldClearButton isShown={false} onClear={vi.fn()} />
	));
	expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
	unmount();
	render(() => <FieldClearButton isShown onClear={vi.fn()} />);
	expect(screen.getByRole("button", { name: "Clear" })).toBeInTheDocument();
});

test("is named by the label when one is given", () => {
	render(() => (
		<FieldClearButton
			isShown
			label="Remove the due date"
			onClear={vi.fn()}
		/>
	));
	expect(
		screen.getByRole("button", { name: "Remove the due date" })
	).toBeInTheDocument();
});

test("a click calls onClear", () => {
	const onClear = vi.fn();
	render(() => <FieldClearButton isShown onClear={onClear} />);
	fireEvent.click(screen.getByRole("button", { name: "Clear" }));
	expect(onClear).toHaveBeenCalledOnce();
});
