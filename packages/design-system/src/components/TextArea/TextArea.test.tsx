import { fireEvent, render, screen } from "@solidjs/testing-library";
import { err } from "neverthrow";
import { createSignal } from "solid-js";
import { describe, vi } from "vitest";

import { TextArea } from "./TextArea.tsx";

test("onInput receives the text, not the event", () => {
	let value: string | undefined;
	render(() => <TextArea label="Notes" onInput={(next) => (value = next)} />);
	fireEvent.input(screen.getByRole("textbox"), {
		target: { value: "hello" },
	});
	expect(value).toBe("hello");
});

test("the label names the textarea", () => {
	render(() => <TextArea label="Notes" onInput={() => {}} />);
	expect(screen.getByRole("textbox", { name: "Notes" })).toBeInTheDocument();
});

test("textarea attributes reach the textarea", () => {
	render(() => (
		<TextArea
			label="Notes"
			placeholder="Add a note"
			maxLength={5}
			readOnly
			onInput={() => {}}
		/>
	));
	const textarea = screen.getByRole("textbox");
	expect(textarea.tagName).toBe("TEXTAREA");
	expect(textarea).toHaveAttribute("placeholder", "Add a note");
	expect(textarea).toHaveAttribute("maxlength", "5");
	expect(textarea).toHaveAttribute("readonly");
});

test("invalid marks the textarea and shows the error text", () => {
	render(() => (
		<TextArea
			label="Notes"
			invalid
			errorText="Too short"
			onInput={() => {}}
		/>
	));
	expect(screen.getByRole("textbox")).toHaveAttribute("aria-invalid", "true");
	expect(screen.getByText("Too short")).toBeInTheDocument();
});

test("helper text stays off the textarea's attributes", () => {
	const { container } = render(() => (
		<TextArea
			label="Notes"
			helperText="Markdown works"
			onInput={() => {}}
		/>
	));
	expect(screen.getByText("Markdown works")).toBeInTheDocument();
	expect(container.querySelector("textarea[helpertext]")).toBeNull();
});

function field(): HTMLTextAreaElement {
	return screen.getByRole<HTMLTextAreaElement>("textbox");
}
function type(text: string): void {
	fireEvent.input(field(), { target: { value: text } });
}

describe("commit contract", () => {
	test("Enter inserts a newline and does not commit", () => {
		const onCommit = vi.fn();
		render(() => <TextArea label="Notes" value="a" onCommit={onCommit} />);
		field().focus();
		type("  b  ");
		fireEvent.keyDown(field(), { key: "Enter" });
		expect(onCommit).not.toHaveBeenCalled();
		fireEvent.blur(field());
		expect(onCommit).toHaveBeenCalledExactlyOnceWith("b", undefined);
	});

	test("Escape reverts and commits nothing", () => {
		const onCommit = vi.fn();
		render(() => <TextArea label="Notes" value="a" onCommit={onCommit} />);
		type("b");
		fireEvent.keyDown(field(), { key: "Escape" });
		fireEvent.blur(field());
		expect(onCommit).not.toHaveBeenCalled();
		expect(field().value).toBe("a");
	});

	test("a cleared optional field commits null", () => {
		const onCommit = vi.fn();
		render(() => <TextArea label="Notes" value="a" onCommit={onCommit} />);
		type("   ");
		fireEvent.blur(field());
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(null, undefined);
	});

	test("a null value shows an empty field", () => {
		render(() => (
			<TextArea label="Notes" value={null} onCommit={vi.fn()} />
		));
		expect(field().value).toBe("");
	});

	test("a resetKey change commits the dirty draft under the key it began on", async () => {
		const onCommit = vi.fn();
		const [id, setId] = createSignal("r1");
		render(() => (
			<TextArea
				label="Notes"
				value="a"
				resetKey={id()}
				onCommit={onCommit}
			/>
		));
		type("b");
		setId("r2");
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(onCommit).toHaveBeenCalledExactlyOnceWith("b", "r1");
	});

	test("a dirty draft commits when the textarea unmounts", () => {
		const onCommit = vi.fn();
		const { unmount } = render(() => (
			<TextArea label="Notes" value="a" onCommit={onCommit} />
		));
		type("b");
		unmount();
		expect(onCommit).toHaveBeenCalledExactlyOnceWith("b", undefined);
	});

	test("a value prop change while dirty keeps the draft", () => {
		const [value, setValue] = createSignal("a");
		render(() => (
			<TextArea label="Notes" value={value()} onCommit={vi.fn()} />
		));
		type("b");
		setValue("c");
		expect(field().value).toBe("b");
	});

	test("a value prop change while clean is shown at once", () => {
		const [value, setValue] = createSignal("a");
		render(() => (
			<TextArea label="Notes" value={value()} onCommit={vi.fn()} />
		));
		setValue("c");
		expect(field().value).toBe("c");
	});

	test("a blank required textarea is refused, reverts and says Required", () => {
		const onCommit = vi.fn();
		render(() => (
			<TextArea label="Notes" value="a" required onCommit={onCommit} />
		));
		type("   ");
		fireEvent.blur(field());
		expect(onCommit).not.toHaveBeenCalled();
		expect(field().value).toBe("a");
		expect(screen.getByText("Required.")).toBeInTheDocument();
	});

	test("a refused save reverts the textarea", async () => {
		render(() => (
			<TextArea
				label="Notes"
				value="a"
				onCommit={() => Promise.resolve(err({ message: "No." }))}
			/>
		));
		type("b");
		fireEvent.blur(field());
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(field().value).toBe("a");
	});
});
