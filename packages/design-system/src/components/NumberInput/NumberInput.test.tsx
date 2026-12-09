import { render, screen, fireEvent, waitFor } from "@solidjs/testing-library";
import { err } from "neverthrow";
import { createSignal, Show } from "solid-js";
import { describe, vi } from "vitest";

import { NumberInput } from "./NumberInput.tsx";

// zag's number-input commits values asynchronously and calls `scrollTo` on the
// input after a change — jsdom lacks it, so stub it on the prototype.
beforeAll(() => {
	if (!(Element.prototype as { scrollTo?: unknown }).scrollTo) {
		Element.prototype.scrollTo = () => {};
	}
});

test("placeholder lands on the input, not the root", () => {
	const { container } = render(() => (
		<NumberInput label="N" placeholder="0" />
	));
	expect(screen.getByRole("spinbutton")).toHaveAttribute("placeholder", "0");
	expect(
		container.querySelector('[data-part="root"][placeholder]')
	).toBeNull();
});

test("onFocus and onBlur fire from the input", () => {
	const events: string[] = [];
	render(() => (
		<NumberInput
			label="N"
			onFocus={() => events.push("focus")}
			onBlur={() => events.push("blur")}
		/>
	));
	const input = screen.getByRole("spinbutton");
	fireEvent.focus(input);
	fireEvent.blur(input);
	expect(events).toEqual(["focus", "blur"]);
});

test("renders label and a single button per trigger (no nested buttons)", () => {
	const { container } = render(() => <NumberInput label="Count" />);
	expect(screen.getByText("Count")).toBeInTheDocument();
	expect(screen.getByLabelText("Increment")).toBeInTheDocument();
	expect(screen.getByLabelText("Decrement")).toBeInTheDocument();
	expect(container.querySelectorAll("button button")).toHaveLength(0);
});

test("onlyAllowTyping hides the increment/decrement control", () => {
	render(() => <NumberInput label="N" onlyAllowTyping />);
	expect(screen.queryByLabelText("Increment")).not.toBeInTheDocument();
	expect(screen.queryByLabelText("Decrement")).not.toBeInTheDocument();
	expect(screen.getByRole("spinbutton")).toBeInTheDocument();
});

test("renders a leading icon when leadingIconName is set", () => {
	render(() => <NumberInput label="N" leadingIconName="tag" />);
	expect(screen.getByText("tag")).toBeInTheDocument();
});

test("allowClearing shows a clear button only while the value is non-empty", async () => {
	render(() => <NumberInput label="N" allowClearing defaultValue="3" />);
	const clear = await screen.findByLabelText("Clear");
	expect(clear).toBeInTheDocument();
	// Clearing empties the input, and the button removes itself once empty.
	fireEvent.click(clear);
	await waitFor(() => {
		expect(screen.queryByLabelText("Clear")).not.toBeInTheDocument();
	});
	expect(screen.getByRole("spinbutton")).toHaveValue("");
});

test("allowClearing renders no clear button while empty", () => {
	render(() => <NumberInput label="N" allowClearing />);
	expect(screen.queryByLabelText("Clear")).not.toBeInTheDocument();
});

test("no clear button without allowClearing, even with a value", () => {
	render(() => <NumberInput label="N" defaultValue="3" />);
	expect(screen.queryByLabelText("Clear")).not.toBeInTheDocument();
});

test("throws on a non-numeric string min", () => {
	expect(() => render(() => <NumberInput label="N" min="abc" />)).toThrow(
		/Invalid min value "abc"/
	);
});

test("mid-range steppers announce no bound reason", () => {
	render(() => <NumberInput label="N" min={0} max={5} defaultValue="2" />);
	expect(screen.getByLabelText("Increment")).not.toHaveAttribute(
		"aria-description"
	);
	expect(screen.getByLabelText("Decrement")).not.toHaveAttribute(
		"aria-description"
	);
});

test("the increment stepper announces the max once it is reached", async () => {
	render(() => <NumberInput label="N" min={0} max={5} defaultValue="5" />);
	await waitFor(() => {
		expect(screen.getByLabelText("Increment")).toHaveAttribute(
			"aria-description",
			"Maximum allowed value reached"
		);
	});
	expect(screen.getByLabelText("Decrement")).not.toHaveAttribute(
		"aria-description"
	);
});

test("a click on the leading icon focuses the input", () => {
	render(() => <NumberInput label="N" leadingIconName="search" />);
	fireEvent.click(screen.getByText("search"));
	expect(screen.getByRole("spinbutton")).toHaveFocus();
});

// zag applies events asynchronously, so assertions wait one macrotask.
function flush(): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, 0);
	});
}

// zag handles typing, blur and Enter only once the input is focused. The
// events are dispatched natively: testing-library's fireEvent.input does
// not reach zag's handlers.
function focusedInput(): HTMLInputElement {
	const input = screen.getByRole<HTMLInputElement>("spinbutton");
	input.focus();
	return input;
}

function typeInto(input: HTMLInputElement, text: string): void {
	input.value = text;
	input.dispatchEvent(new Event("input", { bubbles: true }));
}

function pressEnter(input: HTMLInputElement): void {
	input.dispatchEvent(
		new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
	);
}

// A press: down, let zag apply it, then up. The release is read on the document.
async function pressButton(
	element: Element,
	pointerType = "mouse"
): Promise<void> {
	const init = { bubbles: true, button: 0, pointerType };
	element.dispatchEvent(new PointerEvent("pointerdown", init));
	await flush();
	element.dispatchEvent(new PointerEvent("pointerup", init));
}

describe("onCommit", () => {
	test("typing does not commit", async () => {
		const onCommit = vi.fn();
		render(() => <NumberInput label="N" value="3" onCommit={onCommit} />);
		typeInto(focusedInput(), "35");
		await flush();
		expect(onCommit).not.toHaveBeenCalled();
	});

	test("blur commits the typed number once", async () => {
		const onCommit = vi.fn();
		render(() => <NumberInput label="N" value="3" onCommit={onCommit} />);
		const input = focusedInput();
		typeInto(input, "5");
		input.blur();
		await flush();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(5, undefined);
	});

	test("Enter commits the typed number", async () => {
		const onCommit = vi.fn();
		render(() => <NumberInput label="N" value="3" onCommit={onCommit} />);
		const input = focusedInput();
		typeInto(input, "5");
		pressEnter(input);
		await flush();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(5, undefined);
	});

	test("Enter then blur commits once", async () => {
		const onCommit = vi.fn();
		render(() => <NumberInput label="N" value="3" onCommit={onCommit} />);
		const input = focusedInput();
		typeInto(input, "5");
		pressEnter(input);
		input.blur();
		await flush();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(5, undefined);
	});

	test("blur with an unchanged value does not commit", async () => {
		const onCommit = vi.fn();
		render(() => <NumberInput label="N" value="3" onCommit={onCommit} />);
		focusedInput().blur();
		await flush();
		expect(onCommit).not.toHaveBeenCalled();
	});

	test("an emptied input commits null", async () => {
		const onCommit = vi.fn();
		render(() => <NumberInput label="N" value="3" onCommit={onCommit} />);
		const input = focusedInput();
		typeInto(input, "");
		input.blur();
		await flush();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(null, undefined);
	});

	test("a step-button press commits at once, and the blur after it does not repeat", async () => {
		const onCommit = vi.fn();
		render(() => <NumberInput label="N" value="3" onCommit={onCommit} />);
		const increment = screen.getByLabelText("Increment");
		await pressButton(increment);
		focusedInput().blur();
		await flush();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(4, undefined);
	});

	test("the clear button commits null", async () => {
		const onCommit = vi.fn();
		render(() => (
			<NumberInput
				label="N"
				value="3"
				allowClearing
				onCommit={onCommit}
			/>
		));
		fireEvent.click(screen.getByLabelText("Clear"));
		await flush();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(null, undefined);
	});

	test("a new value prop resets the baseline", async () => {
		const onCommit = vi.fn();
		const [value, setValue] = createSignal("3");
		render(() => (
			<NumberInput label="N" value={value()} onCommit={onCommit} />
		));
		setValue("7");
		focusedInput().blur();
		await flush();
		expect(onCommit).not.toHaveBeenCalled();
		typeInto(focusedInput(), "3");
		focusedInput().blur();
		await flush();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(3, undefined);
	});

	test("the caller's onValueChange still fires while typing", async () => {
		const onValueChange = vi.fn();
		render(() => (
			<NumberInput label="N" value="3" onValueChange={onValueChange} />
		));
		typeInto(focusedInput(), "8");
		await flush();
		expect(onValueChange).toHaveBeenCalled();
		await flush();
		expect(onValueChange.mock.lastCall?.[0]).toMatchObject({ value: "8" });
	});
	test("a resetKey change commits the dirty draft with the old key, then shows the new value", async () => {
		const onCommit = vi.fn();
		const [resetKey, setResetKey] = createSignal("p1");
		render(() => (
			<NumberInput
				label="N"
				value="3"
				resetKey={resetKey()}
				onCommit={onCommit}
			/>
		));
		const input = focusedInput();
		typeInto(input, "");
		await flush();
		setResetKey("p2");
		await flush();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(null, "p1");
		expect(input.value).toBe("3");
		input.blur();
		await flush();
		expect(onCommit).toHaveBeenCalledOnce();
	});

	test("a step press that reaches the max commits once", async () => {
		const onCommit = vi.fn();
		render(() => (
			<NumberInput label="N" value="4" max={5} onCommit={onCommit} />
		));
		await pressButton(screen.getByLabelText("Increment"));
		await flush();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(5, undefined);
	});

	test("stepper presses build on the pending value, and an earlier save's update does not release a later one", async () => {
		const sent: (number | null)[] = [];
		const [value, setValue] = createSignal("3");
		render(() => (
			<NumberInput
				label="N"
				value={value()}
				onCommit={(next) => {
					sent.push(next);
					// The saves stay in flight: only the prop moves.
					return new Promise<never>(() => {});
				}}
			/>
		));
		const increment = screen.getByLabelText("Increment");
		await pressButton(increment);
		await pressButton(increment);
		setValue("4");
		await flush();
		await pressButton(increment);
		await flush();
		expect(sent).toEqual([4, 5, 6]);
	});

	test("a touch press that reaches the max commits once", async () => {
		const onCommit = vi.fn();
		render(() => (
			<NumberInput label="N" value="4" max={5} onCommit={onCommit} />
		));
		await pressButton(screen.getByLabelText("Increment"), "touch");
		await flush();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(5, undefined);
	});

	test("an equal re-notify of the value keeps the typed text", async () => {
		const onCommit = vi.fn();
		const [value, setValue] = createSignal("3", { equals: false });
		render(() => (
			<NumberInput label="N" value={value()} onCommit={onCommit} />
		));
		typeInto(focusedInput(), "5");
		await flush();
		setValue("3");
		await flush();
		expect(focusedInput().value).toBe("5");
		focusedInput().blur();
		await flush();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(5, undefined);
	});

	test("a remote change shows the new value when nothing is typed", async () => {
		const [value, setValue] = createSignal("3");
		render(() => <NumberInput label="N" value={value()} />);
		setValue("7");
		await flush();
		expect(screen.getByRole("spinbutton")).toHaveValue("7");
	});

	test("a remote change while typing keeps the typed text, and commits it on blur", async () => {
		const onCommit = vi.fn();
		const [value, setValue] = createSignal("3");
		render(() => (
			<NumberInput label="N" value={value()} onCommit={onCommit} />
		));
		typeInto(focusedInput(), "5");
		await flush();
		setValue("7");
		await flush();
		expect(focusedInput().value).toBe("5");
		focusedInput().blur();
		await flush();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(5, undefined);
	});

	test("a remote change while typing becomes the baseline: typing it back commits nothing", async () => {
		const onCommit = vi.fn();
		const [value, setValue] = createSignal("3");
		render(() => (
			<NumberInput label="N" value={value()} onCommit={onCommit} />
		));
		typeInto(focusedInput(), "5");
		await flush();
		setValue("7");
		await flush();
		typeInto(focusedInput(), "7");
		focusedInput().blur();
		await flush();
		expect(onCommit).not.toHaveBeenCalled();
	});

	test("a dirty draft is committed when the box unmounts", async () => {
		const onCommit = vi.fn();
		const { unmount } = render(() => (
			<NumberInput label="N" value="3" onCommit={onCommit} />
		));
		typeInto(focusedInput(), "5");
		await flush();
		unmount();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(5, undefined);
	});

	test("a held step button commits once, on release, not per step", async () => {
		const onCommit = vi.fn();
		render(() => (
			<NumberInput label="N" value="3" max={50} onCommit={onCommit} />
		));
		const increment = screen.getByLabelText("Increment");
		const init = { bubbles: true, button: 0, pointerType: "mouse" };
		increment.dispatchEvent(new PointerEvent("pointerdown", init));
		await new Promise((resolve) => setTimeout(resolve, 600));
		expect(onCommit).not.toHaveBeenCalled();
		increment.dispatchEvent(new PointerEvent("pointerup", init));
		await flush();
		expect(onCommit).toHaveBeenCalledTimes(1);
		expect(onCommit.mock.calls[0]?.[0]).toBeGreaterThan(3);
	});

	test("a scrubber drag commits once, on release, not per move", async () => {
		const onCommit = vi.fn();
		render(() => (
			<NumberInput label="N" value="3" max={50} onCommit={onCommit} />
		));
		const scrubber = document.querySelector<HTMLElement>(
			'[data-part="scrubber"]'
		);
		if (!scrubber) throw new Error("scrubber not found");
		const init = { bubbles: true, button: 0, pointerType: "mouse" };
		scrubber.dispatchEvent(new PointerEvent("pointerdown", init));
		scrubber.dispatchEvent(new MouseEvent("mousedown", init));
		await flush();
		for (let move = 0; move < 3; move++) {
			const event = new MouseEvent("mousemove", { bubbles: true });
			Object.defineProperty(event, "movementX", { value: 10 });
			document.dispatchEvent(event);
		}
		await flush();
		expect(onCommit).not.toHaveBeenCalled();
		document.dispatchEvent(new MouseEvent("mouseup", init));
		document.dispatchEvent(new PointerEvent("pointerup", init));
		await flush();
		expect(onCommit).toHaveBeenCalledTimes(1);
		expect(onCommit.mock.calls[0]?.[0]).toBeGreaterThan(3);
	});

	test("a press that reaches the max commits before its release", async () => {
		const onCommit = vi.fn();
		render(() => (
			<NumberInput label="N" value="4" max={5} onCommit={onCommit} />
		));
		const increment = screen.getByLabelText("Increment");
		increment.dispatchEvent(
			new PointerEvent("pointerdown", {
				bubbles: true,
				button: 0,
				pointerType: "mouse",
			})
		);
		await flush();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(5, undefined);
	});

	test("a refused save reverts the box to the value prop", async () => {
		render(() => (
			<NumberInput
				label="N"
				value="3"
				onCommit={() => Promise.resolve(err({ message: "No." }))}
			/>
		));
		const input = focusedInput();
		typeInto(input, "5");
		input.blur();
		await flush();
		expect(input.value).toBe("3");
	});

	test("a value prop change while typing keeps the typed text", async () => {
		const [value, setValue] = createSignal("3");
		render(() => (
			<NumberInput label="N" value={value()} onCommit={vi.fn()} />
		));
		const input = focusedInput();
		typeInto(input, "7");
		await flush();
		setValue("4");
		await flush();
		expect(input.value).toBe("7");
	});

	test("a non-number reverts and says so", async () => {
		const onCommit = vi.fn();
		render(() => <NumberInput label="N" value="3" onCommit={onCommit} />);
		const input = focusedInput();
		typeInto(input, "-");
		await flush();
		input.blur();
		await flush();
		expect(onCommit).not.toHaveBeenCalled();
		expect(screen.getByText("Enter a number.")).toBeInTheDocument();
	});

	test("a required box never commits null", async () => {
		const onCommit = vi.fn();
		render(() => (
			<NumberInput label="N" value="3" required onCommit={onCommit} />
		));
		const input = focusedInput();
		typeInto(input, "");
		input.blur();
		await flush();
		expect(onCommit).not.toHaveBeenCalled();
		expect(screen.getByText("Required.")).toBeInTheDocument();
	});

	test("a dirty box commits when it unmounts", async () => {
		const onCommit = vi.fn();
		const [shown, setShown] = createSignal(true);
		render(() => (
			<Show when={shown()}>
				<NumberInput label="N" value="3" onCommit={onCommit} />
			</Show>
		));
		typeInto(focusedInput(), "6");
		await flush();
		setShown(false);
		await flush();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(6, undefined);
	});

	test("Escape reverts the typed text and commits nothing", async () => {
		const onCommit = vi.fn();
		render(() => <NumberInput label="N" value="3" onCommit={onCommit} />);
		const input = focusedInput();
		typeInto(input, "9");
		await flush();
		input.dispatchEvent(
			new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
		);
		input.blur();
		await flush();
		expect(onCommit).not.toHaveBeenCalled();
		expect(input.value).toBe("3");
	});
});
