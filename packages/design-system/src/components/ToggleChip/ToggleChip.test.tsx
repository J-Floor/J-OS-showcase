// @vitest-environment jsdom
import { fireEvent, render, screen } from "@solidjs/testing-library";
import { describe, expect, test, vi } from "vitest";

import { ToggleChip } from "./ToggleChip.tsx";

describe("ToggleChip", () => {
	test("reports its state through aria-pressed", () => {
		render(() => (
			<ToggleChip isPressed onPressedChange={() => {}}>
				Subject
			</ToggleChip>
		));
		expect(screen.getByRole("button", { name: "Subject" })).toHaveAttribute(
			"aria-pressed",
			"true"
		);
	});

	test("passes the opposite state to onPressedChange on click", () => {
		const onPressedChange = vi.fn();
		render(() => (
			<ToggleChip isPressed={false} onPressedChange={onPressedChange}>
				Actor
			</ToggleChip>
		));
		fireEvent.click(screen.getByRole("button", { name: "Actor" }));
		expect(onPressedChange).toHaveBeenCalledWith(true);
	});

	test("is a button of type button, so it never submits a form", () => {
		render(() => (
			<ToggleChip isPressed onPressedChange={() => {}}>
				Subject
			</ToggleChip>
		));
		expect(screen.getByRole("button")).toHaveAttribute("type", "button");
	});

	test("keeps a caller's class beside its own", () => {
		render(() => (
			<ToggleChip isPressed onPressedChange={() => {}} class="extra">
				Subject
			</ToggleChip>
		));
		expect(screen.getByRole("button").className).toContain("extra");
	});
});
