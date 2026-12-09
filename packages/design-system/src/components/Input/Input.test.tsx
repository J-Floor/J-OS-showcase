import { fireEvent, render, screen } from "@solidjs/testing-library";
import { err } from "neverthrow";
import { createSignal } from "solid-js";
import { describe, vi } from "vitest";

import { DIRTY_DRAFT_ATTRIBUTE } from "../../utils/commitDraft.ts";

import { Input } from "./Input.tsx";

test("calls onValueChange on input", () => {
	let value = "";
	render(() => (
		<Input
			label="Q"
			onValueChange={(event) => (value = event.currentTarget.value)}
		/>
	));
	fireEvent.input(screen.getByRole("textbox"), { target: { value: "hi" } });
	expect(value).toBe("hi");
});

test("merges onValueChange with onInput", () => {
	let fromInput = "";
	let fromValue = "";
	render(() => (
		<Input
			label="Q"
			onInput={(event) => (fromInput = event.currentTarget.value)}
			onValueChange={(event) => (fromValue = event.currentTarget.value)}
		/>
	));
	fireEvent.input(screen.getByRole("textbox"), { target: { value: "yo" } });
	expect(fromInput).toBe("yo");
	expect(fromValue).toBe("yo");
});

test("renders a leading icon when leadingIconName is given", () => {
	render(() => <Input label="Search" leadingIconName="search" />);
	expect(screen.getByText("search")).toBeInTheDocument();
});

test("forwards ref to the underlying input", () => {
	let element: HTMLInputElement | undefined;
	render(() => <Input label="Q" ref={(node) => (element = node)} />);
	expect(element).toBe(screen.getByRole("textbox"));
});

test("rootRef is the whole field around the input", () => {
	let root: HTMLDivElement | undefined;
	render(() => (
		<Input
			label="Q"
			rootRef={(node) => {
				root = node;
			}}
		/>
	));
	const input = screen.getByRole("textbox");
	expect(root).toBeInstanceOf(HTMLDivElement);
	expect(root).not.toBe(input.parentElement);
	expect(root?.contains(input)).toBe(true);
	expect(root?.contains(screen.getByText("Q"))).toBe(true);
});

test("clicking the wrapper focuses the input", () => {
	render(() => <Input label="Q" />);
	const input = screen.getByRole("textbox");
	fireEvent.click(input.parentElement!);
	expect(document.activeElement).toBe(input);
});

test("a click on the leading icon focuses the input and clicks it once", () => {
	const onClick = vi.fn();
	render(() => (
		<Input label="Q" leadingIconName="search" onClick={onClick} />
	));
	fireEvent.click(screen.getByText("search"));
	expect(screen.getByRole("textbox")).toHaveFocus();
	expect(onClick).toHaveBeenCalledTimes(1);
});

test("a click on static trailing content focuses the input and clicks it once", () => {
	const onClick = vi.fn();
	render(() => (
		<Input
			label="Q"
			onClick={onClick}
			trailing={<span data-testid="hint">K</span>}
		/>
	));
	fireEvent.click(screen.getByTestId("hint"));
	expect(screen.getByRole("textbox")).toHaveFocus();
	expect(onClick).toHaveBeenCalledTimes(1);
});

test("a click on the input itself runs its click handler once", () => {
	const onClick = vi.fn();
	render(() => <Input label="Q" onClick={onClick} />);
	fireEvent.click(screen.getByRole("textbox"));
	expect(onClick).toHaveBeenCalledTimes(1);
});

test("a click on a button in the trailing slot leaves the input alone", () => {
	const onClick = vi.fn();
	render(() => (
		<Input label="Q" onClick={onClick} trailing={<button>x</button>} />
	));
	fireEvent.click(screen.getByRole("button", { name: "x" }));
	expect(screen.getByRole("textbox")).not.toHaveFocus();
	expect(onClick).not.toHaveBeenCalled();
});

function field(): HTMLInputElement {
	return screen.getByRole<HTMLInputElement>("textbox");
}
function type(text: string): void {
	fireEvent.input(field(), { target: { value: text } });
}
function settle(): Promise<unknown> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("commit contract", () => {
	test("Enter commits the trimmed text once, and the blur after it does not repeat", () => {
		const onCommit = vi.fn();
		render(() => <Input label="T" value="a" onCommit={onCommit} />);
		field().focus();
		type("  b  ");
		fireEvent.keyDown(field(), { key: "Enter" });
		fireEvent.blur(field());
		expect(onCommit).toHaveBeenCalledExactlyOnceWith("b", undefined);
	});

	test("Enter during IME composition does not commit", () => {
		const onCommit = vi.fn();
		render(() => <Input label="T" value="a" onCommit={onCommit} />);
		field().focus();
		type("b");
		fireEvent.keyDown(field(), { key: "Enter", isComposing: true });
		expect(onCommit).not.toHaveBeenCalled();
		fireEvent.keyDown(field(), { key: "Enter" });
		expect(onCommit).toHaveBeenCalledExactlyOnceWith("b", undefined);
	});

	test("Escape reverts and commits nothing", () => {
		const onCommit = vi.fn();
		render(() => <Input label="T" value="a" onCommit={onCommit} />);
		field().focus();
		type("b");
		fireEvent.keyDown(field(), { key: "Escape" });
		fireEvent.blur(field());
		expect(onCommit).not.toHaveBeenCalled();
		expect(field().value).toBe("a");
	});

	test("a cleared optional field commits null", () => {
		const onCommit = vi.fn();
		render(() => <Input label="T" value="a" onCommit={onCommit} />);
		type("   ");
		fireEvent.blur(field());
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(null, undefined);
	});

	test("a null value shows an empty field", () => {
		render(() => <Input label="T" value={null} onCommit={vi.fn()} />);
		expect(field().value).toBe("");
	});

	test("a cleared required field reverts and says Required", () => {
		const onCommit = vi.fn();
		render(() => (
			<Input label="T" value="a" required onCommit={onCommit} />
		));
		type("");
		fireEvent.blur(field());
		expect(onCommit).not.toHaveBeenCalled();
		expect(field().value).toBe("a");
		expect(screen.getByText("Required.")).toBeInTheDocument();
	});

	test("the committed text shows until the server answers", () => {
		render(() => <Input label="T" value="a" onCommit={vi.fn()} />);
		type("b");
		fireEvent.blur(field());
		expect(field().value).toBe("b");
	});

	test("a refused save reverts", async () => {
		render(() => (
			<Input
				label="T"
				value="a"
				onCommit={() => Promise.resolve(err({ message: "No." }))}
			/>
		));
		type("b");
		fireEvent.blur(field());
		await settle();
		expect(field().value).toBe("a");
	});

	test("a dirty draft marks the input until it commits", () => {
		render(() => <Input label="T" value="a" onCommit={vi.fn()} />);
		type("b");
		expect(field()).toHaveAttribute(DIRTY_DRAFT_ATTRIBUTE);
		fireEvent.blur(field());
		expect(field()).not.toHaveAttribute(DIRTY_DRAFT_ATTRIBUTE);
	});

	test("without onCommit the value prop is shown as given", () => {
		render(() => <Input label="T" value="  a " />);
		expect(field().value).toBe("  a ");
	});

	test("a resetKey change commits the dirty draft under the key it began on", async () => {
		const onCommit = vi.fn();
		const [id, setId] = createSignal("r1");
		render(() => (
			<Input label="T" value="a" resetKey={id()} onCommit={onCommit} />
		));
		type("b");
		setId("r2");
		await settle();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith("b", "r1");
	});

	test("a dirty draft commits when the input unmounts", () => {
		const onCommit = vi.fn();
		const { unmount } = render(() => (
			<Input label="T" value="a" onCommit={onCommit} />
		));
		type("b");
		unmount();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith("b", undefined);
	});

	test("a value prop change while dirty keeps the draft", () => {
		const [value, setValue] = createSignal("a");
		render(() => <Input label="T" value={value()} onCommit={vi.fn()} />);
		type("b");
		setValue("c");
		expect(field().value).toBe("b");
	});

	test("a value prop change while clean is shown at once", () => {
		const [value, setValue] = createSignal("a");
		render(() => <Input label="T" value={value()} onCommit={vi.fn()} />);
		setValue("c");
		expect(field().value).toBe("c");
	});
});
