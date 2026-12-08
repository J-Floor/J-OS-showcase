// @vitest-environment happy-dom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import { afterEach, expect, test, vi } from "vitest";

import {
	PhoneField,
	ProductStageField,
	TeamSizeField,
	VerticalField,
} from "./ProfileFields.tsx";

// The number box is replaced by a stub that captures the props it is given.
// When to commit (once per finished edit, only on a change) is the design
// system's rule and is tested there; the field only passes `onCommit` on.
const numberInput = vi.hoisted(() => ({
	props: undefined as
		| { onCommit?: (value: number | null) => void }
		| undefined,
}));

vi.mock("@j-os/design-system", async (orig) => {
	const actual = await orig<typeof import("@j-os/design-system")>();
	return {
		...actual,
		NumberInput: (props: NonNullable<typeof numberInput.props>) => {
			numberInput.props = props;
			return null;
		},
	};
});

afterEach(cleanup);

test("clearing the team size sends null", () => {
	const onCommit = vi.fn();
	render(() => <TeamSizeField value={3} onCommit={onCommit} />);
	numberInput.props?.onCommit?.(null);
	expect(onCommit).toHaveBeenCalledExactlyOnceWith(null);
});

test("a committed team size is sent as the number", () => {
	const onCommit = vi.fn();
	render(() => <TeamSizeField value={3} onCommit={onCommit} />);
	numberInput.props?.onCommit?.(5);
	expect(onCommit).toHaveBeenCalledExactlyOnceWith(5);
});

test("clearing the phone and blurring commits null", () => {
	const onCommit = vi.fn();
	render(() => <PhoneField value="123" onCommit={onCommit} />);
	const input = screen.getByRole("textbox");
	fireEvent.input(input, { target: { value: "" } });
	fireEvent.blur(input);
	expect(onCommit).toHaveBeenCalledExactlyOnceWith(null, undefined);
});

test("a text edit is committed trimmed", () => {
	const onCommit = vi.fn();
	render(() => <PhoneField value="" onCommit={onCommit} />);
	const input = screen.getByRole("textbox");
	fireEvent.input(input, { target: { value: "  x " } });
	fireEvent.blur(input);
	expect(onCommit).toHaveBeenCalledExactlyOnceWith("x", undefined);
});

test("clearing the product stage sends null", async () => {
	const onCommit = vi.fn();
	render(() => <ProductStageField value="mvp" onCommit={onCommit} />);
	fireEvent.click(screen.getByRole("button", { name: /clear/i }));
	await waitFor(() => {
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(null, undefined);
	});
});

/** The ids the control shows as picked, read from its native select. */
function selectedVerticals(): string[] {
	return [...document.querySelectorAll<HTMLOptionElement>("select option")]
		.filter((option) => option.selected)
		.map((option) => option.value);
}

test("the verticals commit once, when the list closes", async () => {
	const onCommit = vi.fn();
	render(() => <VerticalField value={["ai"]} onCommit={onCommit} />);
	fireEvent.click(screen.getByRole("combobox"));
	fireEvent.click(await screen.findByRole("option", { name: "Agtech" }));
	fireEvent.click(await screen.findByRole("option", { name: "AI / ML" }));
	expect(onCommit).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("combobox"));
	await waitFor(() => {
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(["agtech"]);
	});
});

test("Escape reverts the verticals and commits nothing", async () => {
	const onCommit = vi.fn();
	render(() => <VerticalField value={["ai"]} onCommit={onCommit} />);
	fireEvent.click(screen.getByRole("combobox"));
	fireEvent.click(await screen.findByRole("option", { name: "Agtech" }));
	fireEvent.keyDown(await screen.findByRole("listbox"), { key: "Escape" });
	await waitFor(() => {
		expect(selectedVerticals()).toEqual(["ai"]);
	});
	expect(onCommit).not.toHaveBeenCalled();
});
